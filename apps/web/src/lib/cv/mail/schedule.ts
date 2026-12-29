/** Cuándo toca revisar el correo. Todo sale de lo guardado, así que un reinicio no pierde nada. */

import { addDays, madridDate, madridHour, madridInstant } from '../../madrid-time.ts';

const DAILY_HOUR = 9;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Primera revisión de un buzón recién conectado. */
const FIRST_LOOKBACK_DAYS = 7;
/** Tope tras un parón largo sin candidaturas activas. */
const MAX_LOOKBACK_DAYS = 30;
export const NOTIFY_FAILURE_AFTER_MS = 3 * DAY_MS;

export interface CheckState {
  lastCheckedAt: Date | null;
  lastAttemptAt: Date | null;
  lastError: string | null;
}

/** El buzón rechazó la contraseña: insistir no sirve y Google podría bloquear la cuenta. */
export const AUTH_ERROR = 'mail_auth';

export function isDue(state: CheckState, now: Date): boolean {
  if (state.lastError === AUTH_ERROR) return false;
  if (madridHour(now) < DAILY_HOUR) return false;
  if (state.lastCheckedAt && state.lastCheckedAt >= madridInstant(madridDate(now), DAILY_HOUR)) return false;
  return !state.lastAttemptAt || now.getTime() - state.lastAttemptAt.getTime() >= HOUR_MS;
}

/**
 * Primer día que se mira. IMAP busca por día, y se retrocede uno más por si un
 * correo llegó con retraso; los ya examinados se descartan por su huella.
 */
export function sinceDay(lastCheckedAt: Date | null, now: Date): string {
  const today = madridDate(now);
  if (!lastCheckedAt) return addDays(today, -FIRST_LOOKBACK_DAYS);
  const from = addDays(madridDate(lastCheckedAt), -1);
  const oldest = addDays(today, -MAX_LOOKBACK_DAYS);
  return from < oldest ? oldest : from;
}
