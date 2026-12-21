/**
 * Firma de las URLs del directo HLS.
 *
 * El reproductor HLS nativo de iOS/Safari descarga la playlist y los segmentos
 * desde el proceso multimedia del sistema, que NO envía las cookies de sesión
 * (verificado en producción: el master llega autenticado y lo demás no). Por
 * eso cada URL que sale del master lleva un HMAC de corta vida ligado a la
 * cámara: quien obtuvo el master con sesión puede leer su directo un rato sin
 * depender de cookies.
 *
 * La caducidad va en una rejilla de 15 minutos para que la misma URL se firme
 * IGUAL en cada relectura de la playlist: si cambiara en cada poll, hls.js vería
 * un `#EXT-X-MAP` nuevo cada vez y reiniciaría el buffer (pasó: el directo se
 * quedaba en el primer fotograma).
 *
 * Funciones puras (el secreto entra como parámetro) para poder probarlas.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import type { PlaylistUrls } from './hls-buffer.ts';

export const HLS_TOKEN_TTL_MS = 30 * 60_000;
export const HLS_TOKEN_GRID_MS = 15 * 60_000;

export function hlsExpiry(now = Date.now()): number {
  return Math.ceil((now + HLS_TOKEN_TTL_MS) / HLS_TOKEN_GRID_MS) * HLS_TOKEN_GRID_MS;
}

export function hlsToken(secret: string, cameraId: string, exp: number): string {
  return createHmac('sha256', secret).update(`hls:${cameraId}:${exp}`).digest('base64url');
}

export function verifyHlsToken(
  secret: string,
  cameraId: string,
  tk: string | null,
  expStr: string | null,
  now = Date.now(),
): boolean {
  if (!tk || !expStr) return false;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < now) return false;
  const a = Buffer.from(tk);
  const b = Buffer.from(hlsToken(secret, cameraId, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** URLs firmadas del directo de una cámara (playlist, init por versión y segmentos). */
export function hlsUrls(secret: string, cameraId: string, now = Date.now()): PlaylistUrls & { playlist: string } {
  const exp = hlsExpiry(now);
  const sig = `exp=${exp}&tk=${hlsToken(secret, cameraId, exp)}`;
  const base = `/api/cameras/${cameraId}/stream`;
  return {
    playlist: `${base}?hls=playlist&${sig}`,
    init: (v) => `${base}?hls=init&v=${v}&${sig}`,
    segment: (n) => `${base}?hls=seg&n=${n}&${sig}`,
  };
}
