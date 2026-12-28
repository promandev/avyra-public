/**
 * Luna y sol para la sección del tiempo, calculados en local con `suncalc` (sin
 * llamar a ningún servicio). Todo se expresa en el día local del hogar, que se
 * obtiene con el desfase UTC que da Open-Meteo: el reloj del servidor puede
 * estar en otra zona.
 *
 * La salida y la puesta de la luna se calculan aquí muestreando su altura cada
 * 10 minutos en vez de con `getMoonTimes`, que cuenta el día desde la
 * medianoche del servidor y no desde la del hogar.
 */

import SunCalc from 'suncalc';

export type MoonPhaseKey =
  | 'new'
  | 'waxingCrescent'
  | 'firstQuarter'
  | 'waxingGibbous'
  | 'full'
  | 'waningGibbous'
  | 'lastQuarter'
  | 'waningCrescent';

/** Un punto de la trayectoria: minuto del día local y altura en grados. */
export interface ArcSample {
  minute: number;
  altitude: number;
}

export interface MoonInfo {
  /** 0 nueva · 0,25 cuarto creciente · 0,5 llena · 0,75 cuarto menguante. */
  phase: number;
  phaseKey: MoonPhaseKey;
  /** Porcentaje iluminado, 0–100. */
  illumination: number;
  /** "HH:MM" local; `null` si hoy no sale o no se pone. */
  rise: string | null;
  set: string | null;
  nextFull: { date: string; days: number };
  arc: ArcSample[];
  now: ArcSample;
  /** Hemisferio sur: la parte iluminada se ve al revés. */
  south: boolean;
}

export interface SunArc {
  arc: ArcSample[];
  now: ArcSample;
}

const DEG = 180 / Math.PI;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
/** Altura aparente del borde de la luna al salir (refracción + semidiámetro). */
const MOON_HORIZON = 0.133;
const ARC_STEP = 20;
const RISE_SET_STEP = 10;

/** Ocho fases en bandas alrededor de los cuatro puntos exactos. */
export function moonPhaseKey(phase: number): MoonPhaseKey {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.03 || p >= 0.97) return 'new';
  if (p < 0.22) return 'waxingCrescent';
  if (p < 0.28) return 'firstQuarter';
  if (p < 0.47) return 'waxingGibbous';
  if (p < 0.53) return 'full';
  if (p < 0.72) return 'waningGibbous';
  if (p < 0.78) return 'lastQuarter';
  return 'waningCrescent';
}

/** Día local del hogar: su fecha y el instante UTC de su medianoche. */
export function localDay(now: Date, utcOffsetSeconds: number): { date: string; midnight: number } {
  const local = new Date(now.getTime() + utcOffsetSeconds * 1000);
  const date = local.toISOString().slice(0, 10);
  return { date, midnight: Date.parse(`${date}T00:00:00Z`) - utcOffsetSeconds * 1000 };
}

/** Minutos desde medianoche a "HH:MM". */
export function formatMinute(minute: number): string {
  const m = Math.round(minute) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (DAY_MINUTES * MINUTE_MS));

/**
 * Primeros cruces del umbral en una serie de alturas: subida (sale) y bajada
 * (se pone), interpolados al minuto. `null` si ese cruce no ocurre en la serie.
 */
export function findRiseSet(
  samples: readonly ArcSample[],
  threshold: number,
): { rise: number | null; set: number | null } {
  let rise: number | null = null;
  let set: number | null = null;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const da = a.altitude - threshold;
    const db = b.altitude - threshold;
    if (da === db) continue;
    const crossing = a.minute + ((b.minute - a.minute) * -da) / (db - da);
    if (rise === null && da < 0 && db >= 0) rise = crossing;
    if (set === null && da >= 0 && db < 0) set = crossing;
  }
  return { rise, set };
}

function sampleDay(
  midnight: number,
  step: number,
  altitudeAt: (instant: Date) => number,
): ArcSample[] {
  const samples: ArcSample[] = [];
  for (let minute = 0; minute <= DAY_MINUTES; minute += step) {
    samples.push({ minute, altitude: altitudeAt(new Date(midnight + minute * MINUTE_MS)) });
  }
  return samples;
}

/** Próxima luna llena: avanza hora a hora hasta que la fase cruza 0,5. */
function nextFullMoon(now: Date): Date {
  let prev = SunCalc.getMoonIllumination(now).phase;
  for (let h = 1; h <= 31 * 24; h++) {
    const instant = new Date(now.getTime() + h * 60 * MINUTE_MS);
    const phase = SunCalc.getMoonIllumination(instant).phase;
    if (prev < 0.5 && phase >= 0.5) return instant;
    prev = phase;
  }
  return now;
}

export function moonInfo(now: Date, lat: number, lon: number, utcOffsetSeconds: number): MoonInfo {
  const { date, midnight } = localDay(now, utcOffsetSeconds);
  const altitudeAt = (instant: Date) => SunCalc.getMoonPosition(instant, lat, lon).altitude * DEG;

  const { rise, set } = findRiseSet(sampleDay(midnight, RISE_SET_STEP, altitudeAt), MOON_HORIZON);
  const illum = SunCalc.getMoonIllumination(now);
  const full = nextFullMoon(now);
  const fullDate = localDay(full, utcOffsetSeconds).date;
  const nowMinute = (now.getTime() - midnight) / MINUTE_MS;

  return {
    phase: illum.phase,
    phaseKey: moonPhaseKey(illum.phase),
    illumination: Math.round(illum.fraction * 100),
    rise: rise === null ? null : formatMinute(rise),
    set: set === null ? null : formatMinute(set),
    nextFull: { date: fullDate, days: daysBetween(date, fullDate) },
    arc: sampleDay(midnight, ARC_STEP, altitudeAt),
    now: { minute: nowMinute, altitude: altitudeAt(now) },
    south: lat < 0,
  };
}

export function sunArc(now: Date, lat: number, lon: number, utcOffsetSeconds: number): SunArc {
  const { midnight } = localDay(now, utcOffsetSeconds);
  const altitudeAt = (instant: Date) => SunCalc.getPosition(instant, lat, lon).altitude * DEG;
  return {
    arc: sampleDay(midnight, ARC_STEP, altitudeAt),
    now: { minute: (now.getTime() - midnight) / MINUTE_MS, altitude: altitudeAt(now) },
  };
}

/**
 * Sol cerca del horizonte: es cuando la luz del día hace que una cámara pase de
 * visión nocturna a normal, o al revés. Dentro de casa ocurre desde el crepúsculo
 * hasta algo más de una hora con el sol ya fuera.
 */
export function nearHorizon(at: Date, lat: number, lon: number): boolean {
  const altitude = SunCalc.getPosition(at, lat, lon).altitude * DEG;
  return altitude > -8 && altitude < 12;
}

/**
 * Trazado SVG de la parte iluminada de la luna, en un círculo de radio `r`
 * centrado en (r, r). El borde exterior es medio círculo del lado iluminado y
 * el terminador, media elipse de semieje |cos(2π·fase)|·r: abombada hacia el
 * lado iluminado en creciente y menguante, hacia el oscuro en gibosa.
 *
 * En el hemisferio norte la luna creciente se ilumina por la derecha; en el
 * sur, por la izquierda.
 */
export function moonLitPath(phase: number, r: number, south: boolean): string {
  const p = ((phase % 1) + 1) % 1;
  const k = Math.cos(2 * Math.PI * p);
  const rx = Math.abs(k) * r;
  const litRight = p < 0.5 !== south;
  const crescent = k > 0;
  const limbSweep = litRight ? 1 : 0;
  const terminatorSweep = litRight === crescent ? 0 : 1;
  const f = (n: number) => Number(n.toFixed(3));
  return `M ${f(r)} 0 A ${f(r)} ${f(r)} 0 0 ${limbSweep} ${f(r)} ${f(2 * r)} A ${f(rx)} ${f(r)} 0 0 ${terminatorSweep} ${f(r)} 0 Z`;
}
