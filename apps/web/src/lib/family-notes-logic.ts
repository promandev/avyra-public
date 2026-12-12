/** Reglas puras del tablón de notas: validación y orden. */

import { NOTE_COLORS, NOTE_MAX_LENGTH, type NoteColor } from './family-types.ts';

export type NoteError = 'empty' | 'too_long' | 'invalid_color';

export type NoteInputResult =
  | { ok: true; body: string; color: NoteColor }
  | { ok: false; error: NoteError };

export function validateNote(body: unknown, color: unknown = 'yellow'): NoteInputResult {
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length === 0) return { ok: false, error: 'empty' };
  // Se cuentan caracteres Unicode, no unidades UTF-16: un emoji suma uno.
  if ([...text].length > NOTE_MAX_LENGTH) return { ok: false, error: 'too_long' };
  if (typeof color !== 'string' || !(NOTE_COLORS as readonly string[]).includes(color)) {
    return { ok: false, error: 'invalid_color' };
  }
  return { ok: true, body: text, color: color as NoteColor };
}

export interface SortableNote {
  pinned: boolean;
  createdAt: Date;
}

/** Fijadas primero y, dentro de cada grupo, las más nuevas. */
export function sortNotes<T extends SortableNote>(notes: T[]): T[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}
