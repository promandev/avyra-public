/**
 * Tokens del kit local (sincronizar el banco e importar ofertas). Se enseñan una
 * sola vez al crearlos y en la BD solo queda su hash, como los del kiosco.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const CV_TOKEN_PREFIX = 'avcv_';

export function generateCvToken(): string {
  return CV_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function hashCvToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** El token de una cabecera `Authorization: Bearer avcv_…`, o null. */
export function bearerCvToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  const token = match?.[1];
  if (!token || !token.startsWith(CV_TOKEN_PREFIX) || token.length < CV_TOKEN_PREFIX.length + 40) return null;
  return token;
}

/** Comparación en tiempo constante de dos hashes hex de la misma longitud. */
export function sameHash(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb);
}
