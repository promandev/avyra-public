/**
 * Cálculos de la sección del tiempo que tienen casos límite: sumas de lluvia,
 * tendencia de la presión, escalas de las barras de diez días, categorías de
 * UV, visibilidad y aire, polen y dónde caen el amanecer y el ocaso en la tira
 * de próximas horas. Lógica pura, cubierta por `weather-derive.test.ts`.
 */

import type { SkyPhase } from './kiosk/sky';
import type {
  PollenLevel,
  PollenType,
  Pollutant,
  PressureTrend,
} from './weather-types';

const round1 = (n: number) => Math.round(n * 10) / 10;

// ─── Agrupar y sumar horas ──────────────────────────────────────────────────

/** Las horas de cada fecha pedida, en el orden de las fechas. */
export function groupHoursByDate<T extends { time: string }>(
  hours: readonly T[],
  dates: readonly string[],
): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const date of dates) out[date] = [];
  for (const hour of hours) {
    const bucket = out[hour.time.slice(0, 10)];
    if (bucket) bucket.push(hour);
  }
  return out;
}

/**
 * Lluvia de las 24 h anteriores a la hora actual y de las 24 siguientes
 * (incluida la actual), en mm con un decimal.
 */
export function rainAround(
  hours: readonly { precipitation: number }[],
  nowIdx: number,
): { last: number; next: number } {
  const sum = (from: number, to: number) =>
    hours.slice(Math.max(0, from), Math.max(0, to)).reduce((acc, h) => acc + h.precipitation, 0);
  return { last: round1(sum(nowIdx - 24, nowIdx)), next: round1(sum(nowIdx, nowIdx + 24)) };
}

/**
 * Tendencia de la presión en las próximas tres horas. Hasta 1 hPa arriba o
 * abajo se considera estable: los valores van redondeados a enteros y ese
 * vaivén es ruido, no un cambio de tiempo.
 */
export function pressureTrend(hours: readonly { pressure: number }[], nowIdx: number): PressureTrend {
  const now = hours[nowIdx]?.pressure;
  const later = hours[Math.min(nowIdx + 3, hours.length - 1)]?.pressure;
  if (now == null || later == null) return 'steady';
  const delta = later - now;
  if (delta > 1) return 'rising';
  if (delta < -1) return 'falling';
  return 'steady';
}

// ─── Barras de diez días ────────────────────────────────────────────────────

/** Extremos comunes a todos los días, para que las barras se puedan comparar. */
export function rangeScale(days: readonly { tempMin: number; tempMax: number }[]): {
  min: number;
  max: number;
} {
  if (days.length === 0) return { min: 0, max: 1 };
  const min = Math.min(...days.map((d) => d.tempMin));
  const max = Math.max(...days.map((d) => d.tempMax));
  return max > min ? { min, max } : { min: min - 1, max: max + 1 };
}

/** Posición de una temperatura en la escala, de 0 a 1 (recortada). */
export function rangePosition(value: number, scale: { min: number; max: number }): number {
  const ratio = (value - scale.min) / (scale.max - scale.min);
  return Math.min(1, Math.max(0, ratio));
}

// ─── Categorías ─────────────────────────────────────────────────────────────

export type UvCategory = 'low' | 'moderate' | 'high' | 'veryHigh' | 'extreme';

/** Escala de la OMS. */
export function uvCategory(uv: number): UvCategory {
  const v = Math.round(uv);
  if (v <= 2) return 'low';
  if (v <= 5) return 'moderate';
  if (v <= 7) return 'high';
  if (v <= 10) return 'veryHigh';
  return 'extreme';
}

/**
 * Franja del día con UV de 3 o más, cuando la OMS recomienda protegerse:
 * desde la primera hora que llega hasta el final de la última. `null` si
 * ninguna hora del día la alcanza.
 */
export function uvProtectionWindow(
  hours: readonly { time: string; uvIndex: number }[],
): { from: string; to: string } | null {
  const high = hours.filter((h) => Math.round(h.uvIndex) >= 3);
  if (high.length === 0) return null;
  const last = high[high.length - 1]!;
  const endHour = (Number(last.time.slice(11, 13)) + 1) % 24;
  return { from: high[0]!.time.slice(11, 16), to: `${String(endHour).padStart(2, '0')}:00` };
}

export type VisibilityCategory = 'fog' | 'poor' | 'moderate' | 'clear';

export function visibilityCategory(meters: number): VisibilityCategory {
  if (meters < 1000) return 'fog';
  if (meters < 4000) return 'poor';
  if (meters < 10000) return 'moderate';
  return 'clear';
}

export type AqiCategory = 'good' | 'fair' | 'moderate' | 'poor' | 'veryPoor' | 'extremelyPoor';

/** Bandas del índice europeo (EAQI). */
export function aqiCategory(aqi: number): AqiCategory {
  if (aqi <= 20) return 'good';
  if (aqi <= 40) return 'fair';
  if (aqi <= 60) return 'moderate';
  if (aqi <= 80) return 'poor';
  if (aqi <= 100) return 'veryPoor';
  return 'extremelyPoor';
}

/** El contaminante con el subíndice más alto, el que marca el índice. */
export function dominantPollutant(sub: Record<Pollutant, number | null>): Pollutant | null {
  let best: Pollutant | null = null;
  let bestValue = -Infinity;
  for (const [key, value] of Object.entries(sub) as [Pollutant, number | null][]) {
    if (typeof value === 'number' && value > bestValue) {
      best = key;
      bestValue = value;
    }
  }
  return best;
}

/**
 * Umbrales aproximados (granos/m³) a partir de los que cada polen es moderado
 * o alto. Los árboles y las gramíneas necesitan más carga que la ambrosía o la
 * artemisa para dar síntomas.
 */
const POLLEN_THRESHOLDS: Record<PollenType, { moderate: number; high: number }> = {
  alder: { moderate: 15, high: 90 },
  birch: { moderate: 15, high: 90 },
  olive: { moderate: 15, high: 90 },
  grass: { moderate: 20, high: 50 },
  mugwort: { moderate: 10, high: 50 },
  ragweed: { moderate: 5, high: 20 },
};

const pollenLevel = (type: PollenType, value: number): PollenLevel => {
  const t = POLLEN_THRESHOLDS[type];
  if (value >= t.high) return 'high';
  if (value >= t.moderate) return 'moderate';
  if (value >= 1) return 'low';
  return 'none';
};

const LEVEL_RANK: Record<PollenLevel, number> = { none: 0, low: 1, moderate: 2, high: 3 };

/**
 * El polen más relevante del día: el de nivel más alto y, a igualdad, el más
 * cercano a su umbral alto. `null` si no hay ningún dato (zona sin cobertura).
 */
export function pollenSummary(
  series: Record<PollenType, readonly (number | null)[]>,
): { type: PollenType | null; value: number; level: PollenLevel } | null {
  let covered = false;
  let best: { type: PollenType; value: number; level: PollenLevel; ratio: number } | null = null;

  for (const [type, values] of Object.entries(series) as [PollenType, (number | null)[]][]) {
    const nums = values.filter((v): v is number => typeof v === 'number');
    if (nums.length === 0) continue;
    covered = true;
    const value = Math.round(Math.max(...nums));
    const level = pollenLevel(type, value);
    const ratio = value / POLLEN_THRESHOLDS[type].high;
    if (
      !best ||
      LEVEL_RANK[level] > LEVEL_RANK[best.level] ||
      (LEVEL_RANK[level] === LEVEL_RANK[best.level] && ratio > best.ratio)
    ) {
      best = { type, value, level, ratio };
    }
  }

  if (!covered) return null;
  if (!best || best.level === 'none') return { type: null, value: 0, level: 'none' };
  return { type: best.type, value: best.value, level: best.level };
}

// ─── Sensación térmica, viento ──────────────────────────────────────────────

export type FeelsLikeReason = 'similar' | 'wind' | 'humidity' | 'colder' | 'warmer';

/** Por qué la sensación térmica se separa de la temperatura real. */
export function feelsLikeReason(
  temperature: number,
  feelsLike: number,
  humidity: number,
  windSpeed: number,
): FeelsLikeReason {
  const diff = feelsLike - temperature;
  if (Math.abs(diff) < 2) return 'similar';
  if (diff < 0) return windSpeed >= 10 ? 'wind' : 'colder';
  return humidity >= 60 ? 'humidity' : 'warmer';
}

export type CompassPoint = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

const COMPASS: CompassPoint[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Rumbo de origen del viento (grados) a uno de los ocho puntos cardinales. */
export function compassPoint(degrees: number): CompassPoint {
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS[Math.round(normalized / 45) % 8]!;
}

// ─── Amanecer y ocaso en la tira de horas ───────────────────────────────────

export interface SunEventSlot {
  kind: 'sunrise' | 'sunset';
  /** "HH:MM" local. */
  time: string;
  /** Índice de la hora tras la que va el marcador. */
  afterIndex: number;
}

/**
 * Coloca amanecer y ocaso en la tira de próximas horas: cada uno va justo
 * detrás de la hora en la que cae. Se descartan los que ya han pasado y los
 * que quedan más allá de la última hora de la tira.
 */
export function slotSunEvents(
  hours: readonly { time: string }[],
  days: readonly { sunrise?: string; sunset?: string }[],
  now: string,
): SunEventSlot[] {
  if (hours.length === 0) return [];
  const index = new Map(hours.map((h, i) => [h.time.slice(0, 13), i]));
  const slots: SunEventSlot[] = [];
  for (const day of days) {
    for (const kind of ['sunrise', 'sunset'] as const) {
      const stamp = day[kind];
      if (!stamp || stamp <= now) continue;
      const i = index.get(stamp.slice(0, 13));
      if (i === undefined) continue;
      slots.push({ kind, time: stamp.slice(11, 16), afterIndex: i });
    }
  }
  return slots.sort((a, b) => a.afterIndex - b.afterIndex || a.time.localeCompare(b.time));
}

/** Duración en segundos a "10 h 32 min". Devuelve horas y minutos por separado. */
export function splitDuration(seconds: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.round(seconds / 60));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

// ─── Tinte de la cabecera ───────────────────────────────────────────────────

export type HeroTone = 'day' | 'twilight' | 'night' | 'rain' | 'snow' | 'cloudy';

/**
 * Qué tinte lleva la cabecera: manda el tiempo (lluvia, nieve, nubes) y, con
 * cielo despejado o pocas nubes, la fase del día.
 */
export function heroTone(phase: SkyPhase, family: string): HeroTone {
  if (family === 'rain' || family === 'storm' || family === 'freezing') return 'rain';
  if (family === 'snow') return 'snow';
  if (family === 'cloudy' || family === 'fog') return 'cloudy';
  if (phase === 'night') return 'night';
  if (phase === 'dawn' || phase === 'dusk') return 'twilight';
  return 'day';
}
