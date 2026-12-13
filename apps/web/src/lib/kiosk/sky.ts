/** El cielo del salvapantallas: fase del día y sitio del sol o la luna. Lógica pura. */

export type SkyPhase = 'dawn' | 'day' | 'dusk' | 'night';

/** Si el proveedor no da amanecer y ocaso, los de un día medio. */
const SUNRISE = 7 * 60 + 30;
const SUNSET = 19 * 60 + 30;

export function minutesOf(hhmm: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function skyPhase(now: string, sunrise: string | null, sunset: string | null): SkyPhase {
  const t = minutesOf(now) ?? 12 * 60;
  const up = minutesOf(sunrise) ?? SUNRISE;
  const down = minutesOf(sunset) ?? SUNSET;
  if (t >= up - 40 && t < up + 50) return 'dawn';
  if (t >= down - 60 && t < down + 30) return 'dusk';
  return t >= up + 50 && t < down - 60 ? 'day' : 'night';
}

/**
 * Posición del astro en porcentaje de la pantalla: cruza de izquierda a derecha
 * haciendo un arco entre el amanecer y el ocaso (la luna, del ocaso al amanecer).
 * El arco es bajo para que nunca pase por detrás de las cifras del reloj.
 */
export function orbPosition(now: string, sunrise: string | null, sunset: string | null): { x: number; y: number; moon: boolean } {
  const t = minutesOf(now) ?? 12 * 60;
  const up = minutesOf(sunrise) ?? SUNRISE;
  const down = minutesOf(sunset) ?? SUNSET;
  const moon = t < up || t >= down;
  const start = moon ? down : up;
  const length = moon ? 24 * 60 - down + up : down - up;
  const progress = Math.min(1, Math.max(0, ((t - start + 24 * 60) % (24 * 60)) / Math.max(1, length)));
  return {
    x: Math.round(8 + progress * 84),
    y: Math.round(15 - Math.sin(progress * Math.PI) * 6),
    moon,
  };
}
