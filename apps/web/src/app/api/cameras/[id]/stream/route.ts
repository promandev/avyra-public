/**
 * Directo HLS de las cámaras RTSP, servido desde el buffer de la app.
 *
 * go2rtc 1.9 publica un HLS de solo 2 segmentos (< 1 s de ventana) y desde
 * fuera de casa, con 300 ms o más por petición, el móvil pierde vídeo y se queda
 * con la imagen congelada. Por eso la app no pasa ese HLS tal cual: lo lee desde
 * la red interna con `lib/hls-buffer.ts`, lo reagrupa en segmentos de ~1 s que
 * empiezan en keyframe, mantiene el audio al paso del vídeo y sirve su propia
 * playlist de ~8 s.
 *
 * Rutas:
 *   GET  /api/cameras/[id]/stream                 → master (sesión); arranca o
 *        se une al buffer y espera hasta 20 s a que tenga imagen
 *   GET  /api/cameras/[id]/stream?warm=1          → arranca el buffer sin esperar (204)
 *   GET  /api/cameras/[id]/stream?hls=playlist|init|seg&… → desde memoria, con
 *        el token HMAC de la URL (iOS no manda cookies desde su reproductor)
 *   POST /api/cameras/[id]/stream?close=1         → el modal se cierra: el buffer
 *        para a los ~4 s si nadie más lo lee
 *
 * Ya no se pide a go2rtc ninguna ruta que venga del cliente.
 */
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { auth } from '@/lib/auth';
import { verifyCameraAccess } from '@/lib/camera-access';
import { decrypt } from '@/lib/crypto';
import { env } from '@/lib/env';
import { logCameraEvent } from '@/lib/camera-log';
import { checkCameraUrl, STREAM_CAMERA_SCHEMES } from '@/lib/camera-url-guard';
import { buildGo2rtcSource } from '@/lib/go2rtc-source';
import { getHlsBuffers, summarize } from '@/lib/hls-buffer';
import { hlsUrls, verifyHlsToken } from '@/lib/hls-token';
import { getDb, cameras, devices } from '@pradomotica/db';

export const dynamic = 'force-dynamic';

/** Lo que el master espera a que el buffer tenga init y un segmento (muy por debajo del corte 524 del túnel). */
const MASTER_WAIT_MS = 20_000;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function buffers() {
  return getHlsBuffers({
    go2rtcUrl: env.GO2RTC_URL,
    log: (cameraId, e) =>
      logCameraEvent({
        deviceId: cameraId,
        stage: e.stage,
        level: e.level,
        message: e.message,
        httpStatus: e.httpStatus ?? null,
        detail: e.detail,
      }),
  });
}

async function ensureStream(streamId: string, rtspUrl: string): Promise<boolean> {
  // buildGo2rtcSource es la MISMA función que usa /webrtc — ambos consumidores
  // comparten el stream en go2rtc (mismo streamId), así que deben registrar
  // exactamente el mismo source o se pisarían el uno al otro en cada PUT/PATCH.
  const src = buildGo2rtcSource(rtspUrl);
  try {
    const listRes = await fetch(`${env.GO2RTC_URL}/api/streams`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (listRes.ok) {
      const streams: Record<string, unknown> = await listRes.json();
      if (streamId in streams) {
        const patchRes = await fetch(
          `${env.GO2RTC_URL}/api/streams?src=${encodeURIComponent(src)}&name=${encodeURIComponent(streamId)}`,
          { method: 'PATCH', cache: 'no-store', signal: AbortSignal.timeout(5000) },
        );
        return patchRes.ok;
      }
    }
    const addRes = await fetch(
      `${env.GO2RTC_URL}/api/streams?src=${encodeURIComponent(src)}&name=${encodeURIComponent(streamId)}`,
      { method: 'PUT', cache: 'no-store', signal: AbortSignal.timeout(5000) },
    );
    return addRes.ok;
  } catch {
    return false;
  }
}

function binary(bytes: Uint8Array): NextResponse {
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: { 'Content-Type': 'video/mp4', ...NO_STORE },
  });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = req.nextUrl;
  const hls = searchParams.get('hls');
  if (hls !== null) return serveFromBuffer(req, id, hls);

  // ── Master y calentamiento: siempre con sesión ───────────────────────────
  const warm = searchParams.get('warm') === '1';
  const session = await auth();
  if (!session?.user?.id) {
    console.error(
      `[hls] 401 ${warm ? 'warm' : 'master'} ${id} — cookie=${req.headers.get('cookie') ? 'sí' : 'no'} ua="${(req.headers.get('user-agent') ?? '').slice(0, 60)}"`,
    );
    logCameraEvent({
      deviceId: id,
      level: 'warn',
      stage: 'hls-master',
      httpStatus: 401,
      message: 'Sin sesión al pedir el directo HLS',
      headers: req.headers,
    });
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const userId = session.user.id;
  if (!(await verifyCameraAccess(id, userId))) {
    return new NextResponse('Not found', { status: 404 });
  }

  const db = getDb();
  const [row] = await db
    .select({
      rtspUrlEnc: cameras.rtspUrlEnc,
      go2rtcStreamId: cameras.go2rtcStreamId,
      enabled: devices.enabled,
    })
    .from(cameras)
    .innerJoin(devices, eq(cameras.deviceId, devices.id))
    .where(eq(cameras.deviceId, id))
    .limit(1);

  if (!row || !row.enabled) return new NextResponse('Not found', { status: 404 });
  if (!row.rtspUrlEnc) {
    return new NextResponse('No RTSP URL configured', { status: 422 });
  }

  let rtspUrl: string;
  try {
    rtspUrl = decrypt(row.rtspUrlEnc);
  } catch {
    return new NextResponse('Internal error', { status: 500 });
  }

  // Antes de registrar nada en go2rtc: él se conecta desde su contenedor, donde
  // la app ya no puede comprobar a quién.
  const checked = checkCameraUrl(rtspUrl, { schemes: STREAM_CAMERA_SCHEMES });
  if (!checked.ok) {
    logCameraEvent({
      deviceId: id,
      stage: 'stream',
      httpStatus: 400,
      message: 'URL no permitida',
      detail: { reason: checked.reason },
      userId,
      headers: req.headers,
    });
    return new NextResponse('Invalid stream URL', { status: 400 });
  }
  rtspUrl = checked.url;

  const streamId = row.go2rtcStreamId ?? id;
  const registry = buffers();

  // Si el buffer ya está leyendo ese stream, go2rtc ya lo tiene registrado.
  const running = registry.get(id);
  if (!running || running.stopped || running.streamId !== streamId) {
    const ok = await ensureStream(streamId, rtspUrl);
    if (!ok) {
      logCameraEvent({
        deviceId: id,
        stage: 'hls-master',
        httpStatus: 503,
        message: 'go2rtc no responde al registrar el stream',
        userId,
        headers: req.headers,
      });
      return new NextResponse('go2rtc unavailable', { status: 503 });
    }
  }

  // Abrir el master de go2rtc arranca su productor (ffmpeg) si estaba parado.
  // NO usar stream.mp4 como "kick": cancelar su body hace que go2rtc escriba
  // sobre la conexión cerrada y muera con SIGSEGV, tirando TODOS los directos.
  const buffer = registry.open(id, streamId);
  if (warm) return new NextResponse(null, { status: 204, headers: NO_STORE });

  const t0 = Date.now();
  const ready = await buffer.waitReady(MASTER_WAIT_MS);
  if (!ready.ok) {
    const secs = Math.round(ready.elapsedMs / 1000);
    console.error(`[hls] master ${id} sin imagen tras ${Date.now() - t0} ms → 503`);
    logCameraEvent({
      deviceId: id,
      stage: 'hls-master',
      httpStatus: 503,
      message: ready.timedOut
        ? `El directo HLS no tuvo imagen en ${Math.round(MASTER_WAIT_MS / 1000)} s`
        : `go2rtc no consiguió imagen de la cámara en ${secs} s`,
      userId,
      headers: req.headers,
      detail: { reasons: summarize(ready.reasons) },
    });
    return new NextResponse('Stream unavailable', { status: 503 });
  }

  console.log(`[hls] master ${id} OK (${Date.now() - t0} ms)`);
  const urls = hlsUrls(env.AUTH_SECRET, id);
  const master = ['#EXTM3U', '#EXT-X-VERSION:6', `#EXT-X-STREAM-INF:${buffer.streamInf}`, urls.playlist, ''].join('\n');
  return new NextResponse(master, {
    status: 200,
    headers: { 'Content-Type': 'application/vnd.apple.mpegurl', ...NO_STORE },
  });
}

/** Playlist, init y segmentos: desde memoria, autorizados por el token de la URL. */
function serveFromBuffer(req: NextRequest, id: string, what: string): NextResponse {
  const { searchParams } = req.nextUrl;
  if (!verifyHlsToken(env.AUTH_SECRET, id, searchParams.get('tk'), searchParams.get('exp'))) {
    logCameraEvent({
      deviceId: id,
      level: 'warn',
      stage: 'hls-seg',
      httpStatus: 401,
      message: `Token HLS ${searchParams.get('tk') ? 'caducado o inválido' : 'ausente'}`,
      headers: req.headers,
    });
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const buffer = buffers().get(id);
  if (!buffer || buffer.stopped) {
    // El buffer paró (cerrado o sin peticiones 20 s): el reproductor reintenta
    // con un master nuevo.
    logCameraEvent({
      deviceId: id,
      level: 'warn',
      stage: 'hls-seg',
      httpStatus: 404,
      message: 'El buffer HLS de la cámara ya no existe',
      headers: req.headers,
    });
    return new NextResponse('Not found', { status: 404, headers: NO_STORE });
  }

  if (what === 'playlist') {
    const text = buffer.playlist(hlsUrls(env.AUTH_SECRET, id));
    if (!text) return new NextResponse('Not ready', { status: 404, headers: NO_STORE });
    return new NextResponse(text, {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.apple.mpegurl', ...NO_STORE },
    });
  }
  if (what === 'init') {
    const bytes = buffer.init(Number.parseInt(searchParams.get('v') ?? '', 10));
    return bytes ? binary(bytes) : new NextResponse('Not found', { status: 404, headers: NO_STORE });
  }
  if (what === 'seg') {
    const bytes = buffer.segment(Number.parseInt(searchParams.get('n') ?? '', 10));
    if (bytes) return binary(bytes);
    // Ya salió de los 12 que se guardan: el cliente va más de ~12 s por detrás.
    logCameraEvent({
      deviceId: id,
      level: 'warn',
      stage: 'hls-seg',
      httpStatus: 404,
      message: 'Segmento HLS pedido cuando ya no estaba en el buffer',
      headers: req.headers,
    });
    return new NextResponse('Not found', { status: 404, headers: NO_STORE });
  }
  return new NextResponse('Bad request', { status: 400 });
}

/** El modal avisa de que ya no mira esta cámara (ventana cerrada, grabación o WebRTC). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (req.nextUrl.searchParams.get('close') !== '1') {
    return new NextResponse('Bad request', { status: 400 });
  }
  const session = await auth();
  if (!session?.user?.id) return new NextResponse('Unauthorized', { status: 401 });
  if (!(await verifyCameraAccess(id, session.user.id))) {
    return new NextResponse('Not found', { status: 404 });
  }
  buffers().close(id);
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
