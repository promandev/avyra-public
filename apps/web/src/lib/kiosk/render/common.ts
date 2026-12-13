/** Piezas compartidas por las secciones: contexto, fechas y colores. */

import { HOME_TIME_ZONE } from '../../madrid-time.ts';
import { safeColor } from '../html.ts';

export type Translate = (key: string, values?: Record<string, string | number>) => string;

export interface RenderContext {
  t: Translate;
  /** Etiqueta BCP 47 para `Intl` (es-ES, en-GB, fr-FR). */
  locale: string;
  token: string;
}

export const baseUrl = (token: string) => `/kiosk/${token}`;
export const actionUrl = (token: string) => `/kiosk/${token}/actions`;

export function fmt(locale: string, options: Intl.DateTimeFormatOptions, date: Date): string {
  return new Intl.DateTimeFormat(locale, { timeZone: HOME_TIME_ZONE, ...options }).format(date);
}

export const formatTime = (locale: string, date: Date): string =>
  fmt(locale, { hour: '2-digit', minute: '2-digit', hour12: false }, date);

/** 'YYYY-MM-DD' a un instante de mediodía UTC, que es el mismo día en Madrid. */
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

export const formatDay = (locale: string, day: string, options: Intl.DateTimeFormatOptions): string =>
  fmt(locale, options, noon(day));

/** «lunes» → «Lunes»: sólo la primera letra, que `capitalize` estropearía los meses. */
export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** «7 – 13 de diciembre», o con los dos meses si la semana los cruza. */
export function formatRange(locale: string, from: string, to: string): string {
  const long: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
  const first = from.slice(0, 7) === to.slice(0, 7) ? formatDay(locale, from, { day: 'numeric' }) : formatDay(locale, from, long);
  return `${first} – ${formatDay(locale, to, long)}`;
}

/** Número con la coma del idioma y como mucho un decimal. */
export const formatNumber = (locale: string, value: number): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);

/** Fondo suave del color de una persona. Sólo acepta `#RRGGBB`. */
export function tint(color: string, alpha: number): string {
  const hex = safeColor(color);
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
