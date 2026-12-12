/**
 * Repetición de eventos propios.
 *
 * La regla (RRULE) la construye el servidor desde el formulario, nunca desde
 * texto libre, y la expande `ical.js` sobre la hora de pared de Madrid: cada
 * ocurrencia se calcula en «flotante» y se convierte a UTC con la hora de Madrid
 * de ese día, así las 17:30 siguen siendo las 17:30 al cruzar un cambio de hora.
 *
 * El `UNTIL` no se le pasa a ical.js: lo aplicamos nosotros por día, así «hasta
 * el 20» incluye las 17:30 del 20 sin depender de cómo compare ical.js una fecha
 * con una fecha-hora.
 */

import ICAL from 'ical.js';
import { addDays, madridInstant, madridWallClock } from './madrid-time.ts';

/** Tope de ocurrencias por serie: un feed o una regla rara no debe agotar la CPU. */
export const MAX_OCCURRENCES = 500;
/** Tope de pasos del iterador hasta llegar a la ventana. */
const MAX_STEPS = 20000;

const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;

export type Repeat =
  | { freq: 'weekly'; weekdays: number[]; until: string | null }
  | { freq: 'monthly'; until: string | null }
  | { freq: 'yearly'; until: string | null };

const compact = (day: string) => day.replace(/-/g, '');
const expandDay = (c: string) => `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}`;

/**
 * RRULE de un evento. Mensual y anual fijan el día del mes y el mes con el día
 * de inicio, así un evento del día 31 salta los meses que no lo tienen (RFC 5545)
 * en lugar de caer en el 30.
 */
export function buildRRule(repeat: Repeat, startDay: string): string {
  const [, month, dom] = startDay.split('-').map(Number);
  const parts: string[] = [];
  if (repeat.freq === 'weekly') {
    const days = [...new Set(repeat.weekdays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    if (days.length === 0) throw new Error('weekly repeat needs at least one weekday');
    parts.push('FREQ=WEEKLY', `BYDAY=${days.map((d) => BYDAY[d]).join(',')}`);
  } else if (repeat.freq === 'monthly') {
    parts.push('FREQ=MONTHLY', `BYMONTHDAY=${dom}`);
  } else {
    parts.push('FREQ=YEARLY', `BYMONTH=${month}`, `BYMONTHDAY=${dom}`);
  }
  if (repeat.until) parts.push(`UNTIL=${compact(repeat.until)}`);
  return parts.join(';');
}

/** Inversa de `buildRRule`, para rellenar el formulario de edición. */
export function parseRepeat(rrule: string | null): Repeat | null {
  if (!rrule) return null;
  const map = new Map(rrule.split(';').map((p) => p.split('=') as [string, string]));
  const untilRaw = map.get('UNTIL');
  const until = untilRaw && /^\d{8}/.test(untilRaw) ? expandDay(untilRaw.slice(0, 8)) : null;
  switch (map.get('FREQ')) {
    case 'WEEKLY': {
      const weekdays = (map.get('BYDAY') ?? '')
        .split(',')
        .map((d) => BYDAY.indexOf(d as (typeof BYDAY)[number]))
        .filter((i) => i >= 0);
      return { freq: 'weekly', weekdays, until };
    }
    case 'MONTHLY':
      return { freq: 'monthly', until };
    case 'YEARLY':
      return { freq: 'yearly', until };
    default:
      return null;
  }
}

/** Día de la semana de un 'YYYY-MM-DD' con el lunes en 0. */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return (new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() + 6) % 7;
}

/** Primer día, desde `day` (incluido), cuyo día de la semana está en `weekdays`. */
export function alignToWeekday(day: string, weekdays: number[]): string {
  if (weekdays.length === 0) return day;
  for (let i = 0; i < 7; i++) {
    const candidate = addDays(day, i);
    if (weekdays.includes(weekdayOf(candidate))) return candidate;
  }
  return day;
}

/** Días de calendario entre dos 'YYYY-MM-DD'. */
export function diffDays(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2!, m2! - 1, d2!) - Date.UTC(y1!, m1! - 1, d1!)) / 86_400_000);
}

export interface Series {
  allDay: boolean;
  /** Día completo. */
  startDate: string | null;
  endDate: string | null;
  /** Con hora. */
  startsAt: Date | null;
  endsAt: Date | null;
  rrule: string | null;
  /** Días de Madrid cancelados. */
  exdates: string[];
}

export interface Occurrence {
  /** Día de Madrid en que empieza (es también el que se cancela en `exdates`). */
  day: string;
  endDay: string;
  start: Date | null;
  end: Date | null;
}

/**
 * Ocurrencias de una serie que tocan la ventana [fromDay, toDay], sin las
 * canceladas y con un máximo de `max`. Un evento sin regla es una sola ocurrencia.
 */
export function expandSeries(
  series: Series,
  fromDay: string,
  toDay: string,
  max = MAX_OCCURRENCES,
): Occurrence[] {
  const exdates = new Set(series.exdates);
  const out: Occurrence[] = [];

  // Estructura de una ocurrencia que empieza en `day`.
  let make: (day: string) => Occurrence;
  let firstDay: string;
  if (series.allDay) {
    if (!series.startDate || !series.endDate) return [];
    const span = diffDays(series.startDate, series.endDate);
    firstDay = series.startDate;
    make = (day) => ({ day, endDay: addDays(day, span), start: null, end: null });
  } else {
    if (!series.startsAt || !series.endsAt) return [];
    const wall = madridWallClock(series.startsAt);
    const durationMs = series.endsAt.getTime() - series.startsAt.getTime();
    firstDay = wall.day;
    make = (day) => {
      const start = madridInstant(day, wall.hour, wall.minute);
      const end = new Date(start.getTime() + durationMs);
      return { day, endDay: madridWallClock(end).day, start, end };
    };
  }

  const touchesWindow = (o: Occurrence) =>
    series.allDay ? o.day <= toDay && o.endDay >= fromDay : o.day >= fromDay && o.day <= toDay;

  if (!series.rrule) {
    const o = make(firstDay);
    return touchesWindow(o) && !exdates.has(o.day) ? [o] : [];
  }

  const repeat = parseRepeat(series.rrule);
  const until = repeat?.until ?? null;
  const rule = series.rrule
    .split(';')
    .filter((p) => !p.startsWith('UNTIL='))
    .join(';');

  const [y, m, d] = firstDay.split('-').map(Number);
  const wallStart = series.allDay ? { hour: 0, minute: 0 } : madridWallClock(series.startsAt!);
  const dtstart = ICAL.Time.fromData({
    year: y,
    month: m,
    day: d,
    hour: wallStart.hour,
    minute: wallStart.minute,
    second: 0,
    isDate: series.allDay,
  });
  const iterator = ICAL.Recur.fromString(rule).iterator(dtstart);

  let steps = 0;
  for (;;) {
    const next = iterator.next();
    if (!next || ++steps > MAX_STEPS) break;
    const day = `${String(next.year).padStart(4, '0')}-${String(next.month).padStart(2, '0')}-${String(next.day).padStart(2, '0')}`;
    if (day > toDay) break;
    if (until && day > until) break;
    if (exdates.has(day)) continue;
    const occ = make(day);
    if (!touchesWindow(occ)) continue;
    out.push(occ);
    if (out.length >= max) break;
  }
  return out;
}
