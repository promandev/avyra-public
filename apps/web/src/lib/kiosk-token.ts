/**
 * Secreto de una pantalla de kiosco: 32 bytes aleatorios (256 bits) en base64url.
 * En la base de datos sólo se guarda su SHA-256; el secreto en claro se enseña
 * una vez, al crear la pantalla.
 */

import { createHash, randomBytes } from 'node:crypto';

/** 32 bytes en base64url sin relleno = 43 caracteres. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateKioskToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashKioskToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Descarta de entrada lo que no puede ser un secreto nuestro, sin tocar la base
 * de datos: una ruta cualquiera como `/kiosk/favicon` no cuesta una consulta.
 */
export function isPlausibleKioskToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}
