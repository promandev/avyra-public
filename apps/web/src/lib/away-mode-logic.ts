/**
 * Reglas del modo «Fuera de casa» sin acceso a datos ni a aparatos: es lo que
 * se prueba y lo que comparten servidor y navegador.
 */
import { z } from 'zod';
import { addDays, madridDate, madridInstant, madridWallClock } from './madrid-time.ts';

export const AWAY_MIN_TEMPERATURE = 15;
export const AWAY_MAX_TEMPERATURE = 28;

const minuteOfDay = z.number().int().min(0).max(1439);

export const awaySettingsSchema = z
  .object({
    /** true: la calefacción se queda apagada y `heatingTemperature` no se usa. */
    heatingOff: z.boolean(),
    heatingTemperature: z.number().min(AWAY_MIN_TEMPERATURE).max(AWAY_MAX_TEMPERATURE).multipleOf(0.5),
    lightIds: z.array(z.string().max(64)).max(50),
    /** Minutos desde medianoche, hora de casa. Si el fin es menor, acaba al día siguiente. */
    lightStart: minuteOfDay,
    lightEnd: minuteOfDay,
  })
  .strict()
  .refine((s) => s.lightStart !== s.lightEnd, { path: ['lightEnd'] });

export type AwaySettings = z.infer<typeof awaySettingsSchema>;

export function defaultAwaySettings(lightIds: string[]): AwaySettings {
  return {
    heatingOff: false,
    heatingTemperature: 20,
    lightIds,
    lightStart: 20 * 60,
    lightEnd: 23 * 60 + 30,
  };
}

/** Lo más que se adelanta el encendido y se retrasa el apagado, en minutos. */
export const LIGHT_JITTER_MINUTES = 10;

/** De 0 a 10 minutos, siempre los mismos para el mismo texto (FNV-1a con mezcla final). */
function jitterMinutes(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash ^= hash >>> 16;
  return (hash >>> 0) % (LIGHT_JITTER_MINUTES + 1);
}

/** El encendido y el apagado de una luz para la noche que empieza en `day`. */
export function lightWindow(
  settings: Pick<AwaySettings, 'lightStart' | 'lightEnd'>,
  lightId: string,
  day: string,
): { start: Date; end: Date } {
  const { lightStart, lightEnd } = settings;
  const at = (date: string, minutes: number) =>
    madridInstant(date, Math.floor(minutes / 60), minutes % 60).getTime();
  const endDay = lightEnd > lightStart ? day : addDays(day, 1);
  return {
    start: new Date(at(day, lightStart) - jitterMinutes(`${lightId}:${day}:on`) * 60_000),
    end: new Date(at(endDay, lightEnd) + jitterMinutes(`${lightId}:${day}:off`) * 60_000),
  };
}

/**
 * ¿Debe estar encendida esta luz ahora? Las horas varían unos minutos cada día
 * para que no parezca un temporizador. La variación sale del día y de la luz, no
 * de un sorteo, así que un reinicio a media tarde no la cambia.
 */
export function lightShouldBeOn(
  settings: Pick<AwaySettings, 'lightStart' | 'lightEnd'>,
  lightId: string,
  now: Date,
): boolean {
  const today = madridDate(now);
  // La de ayer puede seguir abierta y la de mañana puede adelantarse a medianoche.
  return [-1, 0, 1].some((delta) => {
    const { start, end } = lightWindow(settings, lightId, addDays(today, delta));
    return now >= start && now < end;
  });
}

export interface HeatingScheduleRow {
  /** 0 = lunes … 6 = domingo. */
  daysOfWeek: number[];
  /** 'HH:MM' */
  startTime: string;
  temperature: number | null;
  hvacMode: string;
  enabled: boolean;
}

/** Lo que se le pide a un termostato. `target` en grados de pantalla. */
export type HeatingWish = { mode: 'off' } | { mode: 'auto' } | { mode: 'heat'; target: number | null };

export function awayHeatingWish(settings: AwaySettings): HeatingWish {
  return settings.heatingOff ? { mode: 'off' } : { mode: 'heat', target: settings.heatingTemperature };
}

/** Lo que las rutinas habrían dejado puesto ahora: la última que tocó. `null` si no hay. */
export function scheduledHeating(rows: HeatingScheduleRow[], now: Date): HeatingWish | null {
  const { day, hour, minute } = madridWallClock(now);
  const today = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const nowMinute = hour * 60 + minute;

  let best: { age: number; row: HeatingScheduleRow } | null = null;
  for (const row of rows) {
    const [h, m] = row.startTime.split(':').map(Number);
    if (!row.enabled || !Number.isInteger(h) || !Number.isInteger(m)) continue;
    for (const weekday of row.daysOfWeek) {
      let age = ((today - weekday + 7) % 7) * 1440 + nowMinute - (h! * 60 + m!);
      if (age < 0) age += 7 * 1440;
      if (!best || age < best.age) best = { age, row };
    }
  }
  if (!best) return null;
  return best.row.hvacMode === 'off' ? { mode: 'off' } : { mode: 'heat', target: best.row.temperature };
}

export interface ClimateReading {
  state: string;
  /** En unidades de HA. */
  target: number | null;
  modes: string[];
}

export function isReadable(reading: ClimateReading | null): reading is ClimateReading {
  return !!reading && reading.state !== 'unavailable' && reading.state !== 'unknown';
}

/** Qué le falta a un termostato para estar como se quiere. */
export function heatingGap(
  reading: ClimateReading,
  wish: HeatingWish,
  scale: number,
): { mode: boolean; target: boolean } {
  if (wish.mode !== 'heat') return { mode: reading.state !== wish.mode, target: false };
  // 'auto' es el programa interno del aparato, salvo en los que no tienen otro modo.
  const following = reading.state === 'auto' && reading.modes.includes('heat');
  const target =
    wish.target !== null && (reading.target === null || Math.abs(reading.target * scale - wish.target) > 0.3);
  return { mode: reading.state === 'off' || following, target };
}

export interface CameraWatch {
  name: string;
  /** Epoch ms desde que no contesta; `null` si contesta. */
  offlineSince: number | null;
  alerted: boolean;
}

export const CAMERA_ALERT_AFTER_MS = 15 * 60_000;
export const CAMERA_CHECK_EVERY_MS = 5 * 60_000;

export function watchCamera(
  previous: CameraWatch | undefined,
  name: string,
  answers: boolean,
  now: number,
): { watch: CameraWatch; alert: 'offline' | 'recovered' | null } {
  if (answers) {
    return {
      watch: { name, offlineSince: null, alerted: false },
      alert: previous?.alerted ? 'recovered' : null,
    };
  }
  const offlineSince = previous?.offlineSince ?? now;
  const alerted = previous?.alerted ?? false;
  const alertNow = !alerted && now - offlineSince >= CAMERA_ALERT_AFTER_MS;
  return { watch: { name, offlineSince, alerted: alerted || alertNow }, alert: alertNow ? 'offline' : null };
}

/** Lo que se ve en la portada. */
export type AwayStatus = 'off' | 'on' | 'restoring';
export type AwayPart = 'heating' | 'schedules' | 'lights' | 'hub';
export interface AwayPending {
  part: AwayPart;
  /** Nombre del aparato; vacío si la parte entera falla. */
  name: string;
}
export interface AwayView {
  status: AwayStatus;
  settings: AwaySettings;
  lights: { id: string; name: string }[];
  pending: AwayPending[];
  camerasOffline: string[];
}
