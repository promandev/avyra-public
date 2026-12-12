/**
 * Cumpleaños derivados de la fecha de nacimiento. No se guardan como eventos:
 * se calculan al pintar la agenda, así que cambiar la fecha los corrige solos.
 */

import { isDayString } from './madrid-time.ts';

export interface BirthdayMember {
  id: string;
  name: string;
  birthDate: string | null;
}

export interface Birthday {
  memberId: string;
  name: string;
  day: string;
  /** Años que cumple ese día. */
  age: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * Día del cumpleaños en un año. Quien nació un 29 de febrero lo celebra el 28
 * en los años que no son bisiestos.
 */
export function anniversaryIn(year: number, birthDate: string): string {
  const month = Number(birthDate.slice(5, 7));
  let day = Number(birthDate.slice(8, 10));
  if (month === 2 && day === 29 && !isLeap(year)) day = 28;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Cumpleaños con fecha entre `fromDay` y `toDay` (ambos incluidos, 'YYYY-MM-DD').
 * Una fecha de nacimiento futura (la de un bebé que aún no ha nacido) no produce
 * nada hasta que pasa: el año de nacimiento no cuenta como cumpleaños.
 */
export function birthdaysBetween(
  members: BirthdayMember[],
  fromDay: string,
  toDay: string,
): Birthday[] {
  const fromYear = Number(fromDay.slice(0, 4));
  const toYear = Number(toDay.slice(0, 4));
  const out: Birthday[] = [];
  for (const m of members) {
    if (!m.birthDate || !isDayString(m.birthDate)) continue;
    const bornYear = Number(m.birthDate.slice(0, 4));
    for (let year = Math.max(fromYear, bornYear + 1); year <= toYear; year++) {
      const day = anniversaryIn(year, m.birthDate);
      if (day < fromDay || day > toDay) continue;
      out.push({ memberId: m.id, name: m.name, day, age: year - bornYear });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
}
