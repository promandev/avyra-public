/**
 * Cuándo toca cada aviso de la agenda y qué dice. Lógica pura: ni base de datos
 * ni envío. Todo en la hora de pared de Madrid.
 */

import type { AgendaEntry } from './family-types.ts';
import { addDays, madridWallClock } from './madrid-time.ts';

export const DIGEST_HOUR = 20;
export const DIGEST_WINDOW_MINUTES = 10;
/** Pasado este margen (la app estaba parada) el recordatorio ya no se manda tarde. */
export const REMINDER_WINDOW_MS = 10 * 60_000;
/** Más de esto no cabe en una notificación. */
const DIGEST_MAX_LINES = 8;

export interface ReminderMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

const URL = '/dashboard/family';

const clock = (instant: Date): string => {
  const w = madridWallClock(instant);
  return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
};

/** Mañana, si ahora es la franja del resumen (20:00–20:09); si no, `null`. */
export function digestDay(now: Date): string | null {
  const w = madridWallClock(now);
  return w.hour === DIGEST_HOUR && w.minute < DIGEST_WINDOW_MINUTES ? addDays(w.day, 1) : null;
}

export function isReminderDue(start: Date, remindMinutes: number, now: Date): boolean {
  const due = start.getTime() - remindMinutes * 60_000;
  return now.getTime() >= due && now.getTime() < due + REMINDER_WINDOW_MS;
}

export interface DueReminder {
  /** Identifica la ocurrencia: es lo que se reclama para no repetir el aviso. */
  key: string;
  entry: AgendaEntry;
  remindMinutes: number;
}

/** De las entradas dadas, las de eventos cuyo recordatorio toca ahora, una vez cada una. */
export function dueReminders(
  entries: AgendaEntry[],
  remindByEvent: ReadonlyMap<string, number>,
  now: Date,
): DueReminder[] {
  const found = new Map<string, DueReminder>();
  for (const entry of entries) {
    if (entry.source !== 'event' || entry.allDay || !entry.start) continue;
    const remindMinutes = remindByEvent.get(entry.sourceId);
    if (remindMinutes === undefined || !isReminderDue(entry.start, remindMinutes, now)) continue;
    // Un evento que pasa de medianoche sale en dos días: es la misma ocurrencia.
    const key = `remind:${entry.sourceId}:${entry.start.toISOString()}`;
    found.set(key, { key, entry, remindMinutes });
  }
  return [...found.values()];
}

const who = (entry: AgendaEntry, names: ReadonlyMap<string, string>): string =>
  entry.memberIds
    .map((id) => names.get(id))
    .filter((name): name is string => Boolean(name))
    .join(', ');

export function reminderMessage(reminder: DueReminder, names: ReadonlyMap<string, string>, now: Date): ReminderMessage {
  const { entry } = reminder;
  const start = entry.start!;
  const startDay = madridWallClock(start).day;
  const today = madridWallClock(now).day;
  const when = `${startDay === today ? '' : startDay === addDays(today, 1) ? 'Mañana ' : ''}${clock(start)}`;
  return {
    title: entry.title,
    body: [when, who(entry, names) || 'Toda la familia', entry.location].filter(Boolean).join(' · '),
    url: URL,
    tag: `family-event-${entry.sourceId}`,
  };
}

/** El resumen de un día; `null` si no hay nada que contar. */
export function digestMessage(entries: AgendaEntry[], names: ReadonlyMap<string, string>): ReminderMessage | null {
  if (entries.length === 0) return null;
  const line = (entry: AgendaEntry) => {
    if (entry.source === 'birthday') return `🎂 Cumpleaños de ${entry.title} (${entry.age})`;
    // Lo que viene de ayer no tiene hora de inicio que anunciar.
    const time = entry.allDay || !entry.start || entry.startDay !== entry.day ? 'Todo el día' : clock(entry.start);
    const people = who(entry, names);
    return `${time} · ${entry.title}${people ? ` (${people})` : ''}`;
  };
  const lines = entries.slice(0, DIGEST_MAX_LINES).map(line);
  if (entries.length > DIGEST_MAX_LINES) lines.push(`… y ${entries.length - DIGEST_MAX_LINES} más`);
  return { title: '📅 Mañana en casa', body: lines.join('\n'), url: URL, tag: 'family-digest' };
}
