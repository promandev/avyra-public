/**
 * Lista blanca de lo que se puede hacer desde un kiosco. Todo lo demás (editar,
 * borrar lo creado en Avyra, personas, calendarios, equipos, pantallas, ajustes)
 * no existe para él.
 */

import { isFace, type Face } from '../family-challenges-logic.ts';
import { parseEventInput, type NormalizedEvent } from '../family-event-input.ts';
import { parseTaskInput, type NormalizedTask } from '../family-tasks-logic.ts';
import { addDays, isDayString, madridDate } from '../madrid-time.ts';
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
  | { action: 'screen.away' }
  /** Un escalón más o menos de brillo, el de día o el de noche según la hora. */
  | { action: 'screen.brightness'; direction: 'up' | 'down' }
  | { action: 'event.add'; event: NormalizedEvent; week: number }
  | { action: 'event.delete'; id: string; week: number }
  | { action: 'task.add'; task: NormalizedTask }
  | { action: 'task.delete'; id: string };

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

/** Sin hora es de todo el día. Sin repetición ni recordatorio: eso, en Avyra. */
function eventFrom(form: FormData): NormalizedEvent | null {
  const time = text(form, 'time');
  const parsed = parseEventInput({
    title: text(form, 'title'),
    category: text(form, 'category') || 'event',
    memberIds: form.getAll('member').filter((v): v is string => typeof v === 'string' && v !== ''),
    allDay: !time,
    // La fecha suelta («otro día») manda sobre los días de la semana a la vista.
    startDate: text(form, 'date') || text(form, 'day'),
    startTime: time,
  });
  return parsed.ok ? parsed.value : null;
}

function taskFrom(form: FormData, today: string): NormalizedTask | null {
  const when = text(form, 'when') || 'today';
  if (!['today', 'tomorrow', 'daily'].includes(when)) return null;
  // Si se marca algún día de la semana, es semanal esos días.
  const weekdays = form.getAll('wd').map(Number);
  const once = weekdays.length === 0 && when !== 'daily';
  const parsed = parseTaskInput({
    title: text(form, 'title'),
    emoji: text(form, 'emoji'),
    memberId: text(form, 'member'),
    schedule: weekdays.length > 0 ? 'weekly' : once ? 'once' : 'daily',
    weekdays,
    dueDate: once ? (when === 'today' ? today : addDays(today, 1)) : '',
  });
  return parsed.ok ? parsed.value : null;
}

/** `null` si la acción no está en la lista o le faltan datos: se responde 400. */
export function parseKioskAction(form: FormData, today = madridDate()): KioskAction | null {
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
    case 'screen.brightness': {
      const direction = text(form, 'direction');
      return direction === 'up' || direction === 'down' ? { action: 'screen.brightness', direction } : null;
    }
    case 'event.add': {
      const event = eventFrom(form);
      return event ? { action: 'event.add', event, week: parseWeek(text(form, 'w')) } : null;
    }
    case 'event.delete':
      return id(text(form, 'id'))
        ? { action: 'event.delete', id: text(form, 'id'), week: parseWeek(text(form, 'w')) }
        : null;
    case 'task.add': {
      const task = taskFrom(form, today);
      return task ? { action: 'task.add', task } : null;
    }
    case 'task.delete':
      return id(text(form, 'id')) ? { action: 'task.delete', id: text(form, 'id') } : null;
    default:
      return null;
  }
}
