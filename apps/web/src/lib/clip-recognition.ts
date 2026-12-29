import 'server-only';
import { and, asc, eq, gte, inArray, isNull, ne, or } from 'drizzle-orm';

import { cameraMotionEvents, cameras, devices, getDb, households } from '@pradomotica/db';
import { TABLET_CAMERA_MODEL } from './camera-access';
import { nearHorizon } from './astro';
import type { AlertDecision, CameraDetectionType } from './camera-alert-policy';
import { cameraHttpBase, keepGenericMotion } from './camera-detection';
import { cameraFetchBuffer, cameraFetchJsonResult } from './camera-fetch';
import { logCameraEvent } from './camera-log';
import {
  drainClips,
  expireClips,
  parseClipRef,
  rescueClips,
  type ClassifyResult,
  type ClipQueueDeps,
} from './clip-queue';
import { decrypt } from './crypto';
import { logEvent } from './event-log';
import { newId } from './id';
import { sendPushToHousehold } from './push';
import { coordinatesOf } from './weather';

/** Contenedor `clip-recognizer`. No hace falta configurarlo: sin él, los avisos salen como movimiento. */
const WORKER_URL = process.env.CLIP_RECOGNIZER_URL || 'http://clip-recognizer:8092';
/** El mismo tope que el reconocedor. Un clip de 60 s ocupa unos 6 MB. */
const MAX_CLIP_BYTES = 20 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const CLASSIFY_TIMEOUT_MS = 90_000;

/** En `globalThis`: el temporizador y el webhook pueden cargar copias distintas del módulo. */
const shared = globalThis as typeof globalThis & { __clipQueue?: { running: boolean; again: boolean } };
const queue = (shared.__clipQueue ??= { running: false, again: false });

/** Clips cuya detección borró el usuario: siguen en la SD, pero no hay que recuperarlos. */
const dismissed = ((globalThis as typeof globalThis & { __dismissedClips?: Set<string> }).__dismissedClips ??=
  new Set<string>());

export function dismissClip(deviceId: string, clipRef: string): void {
  dismissed.add(`${deviceId}/${clipRef}`);
}

type CameraUrls = Pick<typeof cameras.$inferSelect, 'sdHttpUrlEnc' | 'snapshotUrlEnc' | 'rtspUrlEnc'>;

function baseOf(urls: CameraUrls | undefined): string | null {
  const url = urls?.sdHttpUrlEnc ?? urls?.snapshotUrlEnc ?? urls?.rtspUrlEnc;
  if (!url) return null;
  try {
    return cameraHttpBase(decrypt(url));
  } catch {
    // URL cifrada con otra clave: no hay a quién preguntar.
    return null;
  }
}

const URL_COLUMNS = {
  sdHttpUrlEnc: cameras.sdHttpUrlEnc,
  snapshotUrlEnc: cameras.snapshotUrlEnc,
  rtspUrlEnc: cameras.rtspUrlEnc,
};

async function cameraBase(deviceId: string): Promise<string | null> {
  const [row] = await getDb().select(URL_COLUMNS).from(cameras).where(eq(cameras.deviceId, deviceId)).limit(1);
  return baseOf(row);
}

async function classify(deviceId: string, clipRef: string): Promise<ClassifyResult> {
  const base = await cameraBase(deviceId);
  if (!base) return { ok: false, retry: false, error: 'Cámara sin dirección' };

  const clip = await cameraFetchBuffer(`${base}/record/${clipRef}`, DOWNLOAD_TIMEOUT_MS, MAX_CLIP_BYTES);
  if (!clip.ok) return { ok: false, retry: clip.error !== 'HTTP 404', error: `No se pudo bajar el clip: ${clip.error}` };

  try {
    const res = await fetch(`${WORKER_URL}/classify`, {
      method: 'POST',
      body: new Uint8Array(clip.data),
      signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, retry: res.status === 503, error: `Reconocedor: HTTP ${res.status}` };
    }
    const seen = (await res.json()) as Record<'person' | 'pet' | 'light' | 'still' | 'steady', unknown>;
    console.log(`[clips] ${deviceId.slice(-6)} ${clipRef} ${JSON.stringify(seen)}`);
    return {
      ok: true,
      seen: {
        person: seen.person === true,
        pet: seen.pet === true,
        light: seen.light === true,
        still: seen.still === true,
        steady: seen.steady === true,
      },
    };
  } catch (err) {
    const cause = err instanceof Error ? ((err.cause as { code?: string })?.code ?? err.name) : 'error';
    return { ok: false, retry: true, error: `Reconocedor: ${cause}` };
  }
}

const TEXT: Record<CameraDetectionType, { title: string; body: string }> = {
  motion: { title: '🚨 Movimiento sin identificar', body: 'ha grabado movimiento, pero no se distingue qué es.' },
  sound: { title: '🔊 Sonido detectado', body: 'ha detectado un sonido.' },
  human: { title: '🧑 Persona detectada', body: 'ha visto a una persona.' },
  animal: { title: '🐾 Mascota detectada', body: 'ha visto a una mascota.' },
};

/** Manda el aviso de una detección, si toca. Lo usan el webhook y la cola de clips. */
export async function sendCameraAlert(
  event: { id: string; deviceId: string; occurredAt: Date },
  type: CameraDetectionType,
  decision: AlertDecision,
): Promise<void> {
  if (!decision.notify) {
    console.log(`[motion] ${type} ${event.deviceId.slice(-6)} sin aviso: ${decision.reason}`);
    return;
  }
  const [device] = await getDb()
    .select({ name: devices.name, householdId: devices.householdId })
    .from(devices)
    .where(eq(devices.id, event.deviceId))
    .limit(1);
  if (!device) return;
  const at = encodeURIComponent(event.occurredAt.toISOString());
  await sendPushToHousehold(
    device.householdId,
    {
      title: TEXT[type].title,
      body: `La cámara "${device.name}" ${TEXT[type].body}`,
      url: `/dashboard/cameras?camera=${event.deviceId}&t=${at}&event=${event.id}`,
    },
    'cameras',
    event.deviceId,
    decision.audience === 'pets',
  );
}

/** Detecciones de una cámara desde esa hora, sin las que aún esperan a que se mire su clip. */
export async function closedDetections(deviceId: string, since: Date, exceptId?: string) {
  const rows = await getDb()
    .select({
      type: cameraMotionEvents.type,
      recognition: cameraMotionEvents.recognition,
      hasPet: cameraMotionEvents.hasPet,
      occurredAt: cameraMotionEvents.occurredAt,
      clipRef: cameraMotionEvents.clipRef,
    })
    .from(cameraMotionEvents)
    .where(
      and(
        eq(cameraMotionEvents.deviceId, deviceId),
        gte(cameraMotionEvents.occurredAt, since),
        or(isNull(cameraMotionEvents.recognition), ne(cameraMotionEvents.recognition, 'pending')),
        exceptId ? ne(cameraMotionEvents.id, exceptId) : undefined,
      ),
    );
  return rows.map(({ recognition, clipRef, ...row }) => ({
    ...row,
    type: recognition === 'light' || recognition === 'still' ? recognition : row.type,
    endedAt: (clipRef && parseClipRef(clipRef)?.end) || undefined,
  }));
}

async function twilight(deviceId: string, at: Date): Promise<boolean> {
  const [home] = await getDb()
    .select({ address: households.address })
    .from(devices)
    .innerJoin(households, eq(households.id, devices.householdId))
    .where(eq(devices.id, deviceId))
    .limit(1);
  const place = home?.address ? await coordinatesOf(home.address) : null;
  return place ? nearHorizon(at, place.lat, place.lon) : false;
}

const deps: ClipQueueDeps = {
  now: () => new Date(),
  async pending() {
    const rows = await getDb()
      .select({
        id: cameraMotionEvents.id,
        deviceId: cameraMotionEvents.deviceId,
        occurredAt: cameraMotionEvents.occurredAt,
        queuedAt: cameraMotionEvents.queuedAt,
        clipRef: cameraMotionEvents.clipRef,
      })
      .from(cameraMotionEvents)
      .where(eq(cameraMotionEvents.recognition, 'pending'))
      .orderBy(asc(cameraMotionEvents.queuedAt), asc(cameraMotionEvents.occurredAt));
    return rows.map((r) => ({ ...r, queuedAt: r.queuedAt ?? r.occurredAt }));
  },
  async listClips(deviceId, dirnames) {
    const base = await cameraBase(deviceId);
    if (!base) return null;
    const clips = [];
    // De una en una: la web de la cámara admite muy pocas conexiones.
    for (const dirname of dirnames) {
      const res = await cameraFetchJsonResult<{ records?: { filename?: unknown }[] }>(
        `${base}/cgi-bin/eventsfile.sh?dirname=${dirname}`,
      );
      if (!res.ok) return null;
      for (const { filename } of res.data.records ?? []) {
        const clip = parseClipRef(`${dirname}/${String(filename)}`);
        if (clip) clips.push(clip);
      }
    }
    return clips;
  },
  async known(deviceId, refs) {
    const rows = await getDb()
      .select({ ref: cameraMotionEvents.clipRef })
      .from(cameraMotionEvents)
      .where(and(eq(cameraMotionEvents.deviceId, deviceId), inArray(cameraMotionEvents.clipRef, refs)));
    return new Set([
      ...rows.flatMap((r) => (r.ref ? [r.ref] : [])),
      ...refs.filter((ref) => dismissed.has(`${deviceId}/${ref}`)),
    ]);
  },
  async assign(id, clip) {
    await getDb()
      .update(cameraMotionEvents)
      .set({ clipRef: clip.ref, occurredAt: clip.start })
      .where(eq(cameraMotionEvents.id, id));
  },
  async add(from, clip) {
    await getDb()
      .insert(cameraMotionEvents)
      .values({
        id: newId(),
        deviceId: from.deviceId,
        occurredAt: clip.start,
        type: 'motion',
        recognition: 'pending',
        queuedAt: from.queuedAt,
        clipRef: clip.ref,
      })
      .onConflictDoNothing();
  },
  async discard(id) {
    await getDb().delete(cameraMotionEvents).where(eq(cameraMotionEvents.id, id));
  },
  async rescue(deviceId, clip) {
    await getDb()
      .insert(cameraMotionEvents)
      .values({
        id: newId(),
        deviceId,
        occurredAt: clip.start,
        type: 'motion',
        recognition: 'pending',
        queuedAt: new Date(),
        clipRef: clip.ref,
      })
      .onConflictDoNothing();
  },
  classify,
  twilight,
  async finish(id, type, seen, quiet) {
    const closed = await getDb()
      .update(cameraMotionEvents)
      .set({
        type,
        recognition: quiet ?? (seen ? 'done' : 'failed'),
        hasPerson: seen?.person ?? false,
        hasPet: seen?.pet ?? false,
      })
      .where(and(eq(cameraMotionEvents.id, id), eq(cameraMotionEvents.recognition, 'pending')))
      .returning({ id: cameraMotionEvents.id });
    return closed.length > 0;
  },
  history: closedDetections,
  alert: sendCameraAlert,
  problem: (deviceId, message) => logCameraEvent({ deviceId, stage: 'recognition', level: 'warn', message }),
};

/** Pone la cola en marcha. Si ya lo está, dará otra vuelta al acabar. No espera al resultado. */
export function kickClipQueue(): void {
  if (queue.running) {
    queue.again = true;
    return;
  }
  queue.running = true;
  void (async () => {
    do {
      queue.again = false;
      await drainClips(deps);
    } while (queue.again);
  })()
    .catch((err) => console.error('[clips] Queue failed:', err instanceof Error ? err.message : err))
    .finally(() => {
      queue.running = false;
    });
}

export async function runClipTick(): Promise<void> {
  await expireClips(deps);
  kickClipQueue();
}

/** Cámaras activas con tarjeta propia; las tabletas no graban clips. */
async function recordingCameras() {
  const rows = await getDb()
    .select({ id: devices.id, name: devices.name, model: cameras.model, ...URL_COLUMNS })
    .from(devices)
    .innerJoin(cameras, eq(cameras.deviceId, devices.id))
    .where(and(eq(devices.type, 'camera'), eq(devices.enabled, true)));
  return rows.flatMap((row) => {
    const base = row.model === TABLET_CAMERA_MODEL ? null : baseOf(row);
    return base ? [{ id: row.id, name: row.name, base }] : [];
  });
}

/** Busca en las cámaras clips de los que no llegó aviso. */
export async function rescueLostClips(): Promise<void> {
  const list = await recordingCameras();
  if (await rescueClips(list.map((c) => c.id), deps)) kickClipQueue();
}

/** Que las cámaras graben con cualquier movimiento: quién sale lo dice Avyra, no la cámara. */
export async function checkCameraModes(): Promise<void> {
  for (const row of await recordingCameras()) {
    const result = await keepGenericMotion(row.base);
    if (result === 'restored') {
      logEvent('camera.mode_restored', { target: row.id, metadata: { name: row.name } });
    } else if (result === 'rejected') {
      logCameraEvent({ deviceId: row.id, stage: 'mode', message: 'La cámara no vuelve a «cualquier movimiento»' });
    }
  }
}
