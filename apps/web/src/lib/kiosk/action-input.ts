/**
 * Lista blanca de lo que se puede hacer desde un kiosco. Todo lo demás (eventos,
 * personas, calendarios, equipos, pantallas, ajustes) no existe para él.
 */

import { isFace, type Face } from '../family-challenges-logic.ts';
import { isDayString } from '../madrid-time.ts';
import { parseWeek } from './sections.ts';

export type KioskAction =
  | { action: 'task.toggle'; id: string; done: boolean }
  | { action: 'note.add'; body: string; color: string }
  | { action: 'note.delete'; id: string }
  | { action: 'shopping.add'; list: string; item: string }
  | { action: 'shopping.toggle'; list: string; uid: string; done: boolean }
  /** `level: null` quita la carita. */
  | { action: 'challenge.mark'; id: string; day: string; level: Face | null }
  | { action: 'calendar.refresh'; week: number }
  /** Apaga esta pantalla hasta que alguien la toque. */
  | { action: 'screen.away' };

export const SHOPPING_ITEM_MAX = 200;

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const flag = (form: FormData, key: string): boolean | null => {
  const v = text(form, key);
  return v === '1' ? true : v === '0' ? false : null;
};
const id = (v: string): boolean => v.length > 0 && v.length <= 200;

/** `null` si la acción no está en la lista o le faltan datos: se responde 400. */
export function parseKioskAction(form: FormData): KioskAction | null {
  switch (text(form, 'action')) {
    case 'task.toggle': {
      const done = flag(form, 'done');
      return id(text(form, 'id')) && done !== null ? { action: 'task.toggle', id: text(form, 'id'), done } : null;
    }
    case 'note.add': {
      // La longitud y el color los valida el dominio, con su propio mensaje.
      const body = text(form, 'body');
      return body ? { action: 'note.add', body, color: text(form, 'color') || 'yellow' } : null;
    }
    case 'note.delete':
      return id(text(form, 'id')) ? { action: 'note.delete', id: text(form, 'id') } : null;
    case 'shopping.add': {
      const item = text(form, 'item');
      const list = text(form, 'list');
      return id(list) && item.length > 0 && item.length <= SHOPPING_ITEM_MAX
        ? { action: 'shopping.add', list, item }
        : null;
    }
    case 'shopping.toggle': {
      const done = flag(form, 'done');
      const list = text(form, 'list');
      const uid = text(form, 'uid');
      return id(list) && id(uid) && done !== null ? { action: 'shopping.toggle', list, uid, done } : null;
    }
    case 'challenge.mark': {
      const day = text(form, 'day');
      const level = text(form, 'level');
      if (!id(text(form, 'id')) || !isDayString(day) || !(level === 'none' || isFace(level))) return null;
      return { action: 'challenge.mark', id: text(form, 'id'), day, level: level === 'none' ? null : (level as Face) };
    }
    case 'calendar.refresh':
      return { action: 'calendar.refresh', week: parseWeek(text(form, 'w')) };
    case 'screen.away':
      return { action: 'screen.away' };
    default:
      return null;
  }
}
