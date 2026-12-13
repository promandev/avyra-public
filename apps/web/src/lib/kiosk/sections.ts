/** Secciones del kiosco y los parámetros de la URL. Lista blanca: nada libre. */

import type { KioskAction } from './action-input.ts';

export const SECTIONS = ['calendar', 'challenges', 'tasks', 'shopping', 'notes', 'weather'] as const;
export type Section = (typeof SECTIONS)[number];

/** Semanas que se pueden mirar: una atrás y ocho adelante (la ventana de los calendarios). */
export const WEEK_MIN = -1;
export const WEEK_MAX = 8;

export const parseSection = (value: unknown): Section | null =>
  SECTIONS.includes(value as Section) ? (value as Section) : null;

export function parseWeek(value: unknown): number {
  const n = typeof value === 'string' && /^-?\d{1,2}$/.test(value) ? Number(value) : 0;
  return Math.min(WEEK_MAX, Math.max(WEEK_MIN, n));
}

/** A qué sección vuelve cada acción cuando no hay JavaScript. */
export function sectionForAction(action: KioskAction['action']): Section {
  if (action.startsWith('task.')) return 'tasks';
  if (action === 'challenge.mark') return 'challenges';
  if (action === 'calendar.refresh' || action.startsWith('screen.') || action.startsWith('event.')) return 'calendar';
  return action.startsWith('note.') ? 'notes' : 'shopping';
}
