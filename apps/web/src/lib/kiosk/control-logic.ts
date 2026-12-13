/**
 * Ajustes remotos del iPad del kiosco y lo que él informa. Sin acceso a datos:
 * es lo que se prueba. El iPad aplica la precedencia de pantalla (forzada >
 * fuera de casa > horario > encendida); aquí sólo se decide qué se le manda.
 */

import { z } from 'zod';
import { addDays, madridDate, madridInstant } from '../madrid-time.ts';

export type ScreenOverride = 'auto' | 'on' | 'off';
export type ChargeMode = 'auto' | 'full';

export interface KioskControl {
  away: boolean;
  screenOverride: ScreenOverride;
  /** Segundos Unix en los que caduca el forzado; 0 si no caduca o no hay. */
  overrideUntil: number;
  /** Brillo en %. */
  dayBrightness: number;
  nightBrightness: number;
  /** Minutos desde medianoche. Iguales = sin horario de apagado. */
  offStart: number;
  offEnd: number;
  wakeOnTouch: boolean;
  chargeMode: ChargeMode;
  /** Cuando crece, la app recarga la página. */
  reloadSeq: number;
  /** «Fuera de casa» puesto desde la propia pantalla: el primer toque lo quita. */
  awayByScreen: boolean;
  /** Distingue cada «Me voy», para que un aviso de vuelta atrasado no quite el siguiente. */
  awaySeq: number;
}

export const DEFAULT_CONTROL: KioskControl = {
  away: false,
  screenOverride: 'auto',
  overrideUntil: 0,
  dayBrightness: 80,
  nightBrightness: 15,
  offStart: 0,
  offEnd: 8 * 60,
  wakeOnTouch: true,
  chargeMode: 'auto',
  reloadSeq: 0,
  awayByScreen: false,
  awaySeq: 0,
};

const minuteOfDay = z.number().int().min(0).max(1439);

export const controlPatchSchema = z
  .object({
    away: z.boolean(),
    screenOverride: z.enum(['auto', 'on', 'off']),
    dayBrightness: z.number().int().min(5).max(100),
    nightBrightness: z.number().int().min(1).max(100),
    offStart: minuteOfDay,
    offEnd: minuteOfDay,
    wakeOnTouch: z.boolean(),
    chargeMode: z.enum(['auto', 'full']),
    reload: z.literal(true),
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);

export type KioskControlPatch = z.infer<typeof controlPatchSchema>;

/** Próximo inicio o fin del horario de apagado (hora de casa), en segundos; 0 si no hay horario. */
export function nextBoundary(now: Date, offStart: number, offEnd: number): number {
  if (offStart === offEnd) return 0;
  const today = madridDate(now);
  const upcoming = [today, addDays(today, 1)]
    .flatMap((day) => [offStart, offEnd].map((m) => madridInstant(day, Math.floor(m / 60), m % 60).getTime()))
    .filter((ms) => ms > now.getTime());
  return Math.floor(Math.min(...upcoming) / 1000);
}

/** Un forzado caducado vuelve a ser automático. */
export function effectiveControl(control: KioskControl, now: Date): KioskControl {
  const expired = control.overrideUntil > 0 && now.getTime() >= control.overrideUntil * 1000;
  return expired ? { ...control, screenOverride: 'auto', overrideUntil: 0 } : control;
}

export function applyPatch(current: KioskControl, patch: KioskControlPatch, now: Date): KioskControl {
  const { reload, ...changes } = patch;
  const next: KioskControl = { ...effectiveControl(current, now), ...changes };
  if (reload) next.reloadSeq += 1;
  // Lo que se decide desde Avyra ya no lo puede deshacer un toque.
  if (patch.away !== undefined) next.awayByScreen = false;
  // Activar «fuera de casa» anula un forzado anterior: si no, un «encendida» lo dejaría sin efecto.
  if (patch.away && patch.screenOverride === undefined) next.screenOverride = 'auto';

  if (next.screenOverride === 'auto') next.overrideUntil = 0;
  else if (patch.screenOverride !== undefined || patch.offStart !== undefined || patch.offEnd !== undefined) {
    next.overrideUntil = nextBoundary(now, next.offStart, next.offEnd);
  }
  return next;
}

const BRIGHTNESS_STEPS = [1, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

/**
 * El siguiente escalón de brillo desde la pantalla. Los mínimos son los de Avyra:
 * 5 de día (que no parezca apagada) y 1 de noche.
 */
export function stepBrightness(value: number, direction: 'up' | 'down', night: boolean): number {
  const min = night ? 1 : 5;
  const next =
    direction === 'up'
      ? BRIGHTNESS_STEPS.find((s) => s > value)
      : [...BRIGHTNESS_STEPS].reverse().find((s) => s < value);
  return Math.max(min, next ?? value);
}

/** «Me voy», pulsado en la pantalla. */
export function startScreenAway(current: KioskControl, now: Date): KioskControl {
  return {
    ...effectiveControl(current, now),
    away: true,
    awayByScreen: true,
    awaySeq: current.awaySeq + 1,
    screenOverride: 'auto',
    overrideUntil: 0,
  };
}

/**
 * Alguien tocó la pantalla al volver. `null` si ese «Me voy» ya no es el vigente
 * (se quitó, hubo otro después o ahora manda lo puesto desde Avyra).
 */
export function endScreenAway(current: KioskControl, seq: number): KioskControl | null {
  if (!current.away || !current.awayByScreen || current.awaySeq !== seq) return null;
  return { ...current, away: false, awayByScreen: false };
}

/** Lo que informa el iPad. Cualquier otra clave (p. ej. ajustes) se descarta. */
export const statusSchema = z.object({
  v: z.literal(1),
  battery: z.number().int().min(0).max(100),
  charging: z.boolean(),
  external: z.boolean(),
  temperature: z.number().min(-20).max(100).nullable(),
  screen: z.enum(['on', 'off']),
  /** `absent`: sin jailbreak o sin servicio. `unavailable`: el puerto no obedece. */
  chargeControl: z.enum(['ok', 'unavailable', 'absent']),
  appVersion: z.string().max(20),
  /** El `awaySeq` que un toque dio por terminado. */
  awayEnded: z.number().int().min(0).optional(),
});

export type KioskStatus = z.infer<typeof statusSchema>;

const PERSIST_EVERY_MS = 15 * 60_000;
const PERSIST_MIN_MS = 60_000;

/**
 * Cuándo merece la pena escribir en la microSD de la Raspberry: cada 15 minutos,
 * o antes (nunca más de una vez por minuto) si cambia la pantalla, el cargador o
 * el control de carga.
 */
export function shouldPersist(
  saved: { status: KioskStatus; at: number } | undefined,
  next: KioskStatus,
  now: number,
): boolean {
  if (!saved) return true;
  const age = now - saved.at;
  if (age >= PERSIST_EVERY_MS) return true;
  const changed =
    saved.status.screen !== next.screen ||
    saved.status.external !== next.external ||
    saved.status.chargeControl !== next.chargeControl;
  return changed && age >= PERSIST_MIN_MS;
}

/** El iPad informa cada 10 s; un minuto de silencio es estar desconectado. */
export function isOnline(statusAt: number | undefined, now: number): boolean {
  return statusAt !== undefined && now - statusAt <= 60_000;
}
