/** Fechas y horas siempre en la zona de casa, se mire desde donde se mire. */

const ZONE = 'Europe/Madrid';

/** 'YYYY-MM-DD' formateado; se usa el mediodía UTC, que es el mismo día en Madrid. */
export function formatDay(locale: string, day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { timeZone: ZONE, ...options }).format(new Date(`${day}T12:00:00Z`));
}

export function formatTime(locale: string, date: Date): string {
  return new Intl.DateTimeFormat(locale, { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

export function formatStamp(locale: string, date: Date): string {
  return new Intl.DateTimeFormat(locale, { timeZone: ZONE, dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Nombres de los días, lunes primero (el 1 de enero de 2024 fue lunes). */
export function weekdayNames(locale: string): string[] {
  return Array.from({ length: 7 }, (_, i) => capitalize(formatDay(locale, `2024-01-0${i + 1}`, { weekday: 'short' })));
}
