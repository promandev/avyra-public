/**
 * De un texto ICS a ocurrencias dentro de un rango de días de Madrid. Cubre lo
 * que traen Google, Apple, Outlook y fixtur.es: zonas horarias, días completos,
 * series con excepciones y cancelaciones. `ical.js` resuelve los `TZID` con el
 * `VTIMEZONE` del propio fichero.
 */

import ICAL from 'ical.js';
import { addDays, madridInstant, madridWallClock } from './madrid-time.ts';

export interface IcsOccurrence {
  uid: string;
  title: string;
  allDay: boolean;
  day: string;
  endDay: string;
  start: Date | null;
  end: Date | null;
  location: string | null;
}

export interface ParsedCalendar {
  calName: string | null;
  occurrences: IcsOccurrence[];
}

const MAX_OCCURRENCES = 2000;
const MAX_ITERATIONS = 20_000;
/** Margen hacia atrás: una ocurrencia de varios días puede haber empezado antes. */
const LOOKBACK_DAYS = 62;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const dayOf = (t: ICAL.Time) => `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;

function toInstant(t: ICAL.Time): Date {
  // Sin zona («hora flotante»): es la hora de pared de casa, no la del servidor.
  if (!t.zone || t.zone === ICAL.Timezone.localTimezone) return madridInstant(dayOf(t), t.hour, t.minute);
  return new Date(t.toUnixTime() * 1000);
}

const textOf = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text : null;
};

const asAddress = (value: unknown): string =>
  String(value ?? '')
    .replace(/^mailto:/i, '')
    .trim()
    .toLowerCase();

const isAddress = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);

/**
 * La cuenta dueña del calendario, sacada de la propia dirección: las de Google
 * son `…/calendar/ical/<cuenta>/private-…/basic.ics`. No se guarda en ningún sitio.
 */
export function addressesInFeedUrl(url: string): string[] {
  const segment = /\/calendar\/ical\/([^/]+)\//.exec(url)?.[1];
  if (!segment) return [];
  try {
    const address = asAddress(decodeURIComponent(segment));
    return isAddress(address) ? [address] : [];
  } catch {
    return [];
  }
}

/** La invitación que la cuenta propia rechazó: Google la oculta y aquí también. */
function declinedBy(component: ICAL.Component, self: ReadonlySet<string>): boolean {
  if (self.size === 0) return false;
  return component
    .getAllProperties('attendee')
    .some(
      (attendee) =>
        String(attendee.getParameter('partstat') ?? '').toUpperCase() === 'DECLINED' &&
        self.has(asAddress(attendee.getFirstValue())),
    );
}

function toOccurrence(
  event: ICAL.Event,
  start: ICAL.Time,
  end: ICAL.Time,
  self: ReadonlySet<string>,
): IcsOccurrence | null {
  if (textOf(event.component.getFirstPropertyValue('status'))?.toUpperCase() === 'CANCELLED') return null;
  if (declinedBy(event.component, self)) return null;
  const base = {
    uid: event.uid ?? '',
    title: textOf(event.summary) ?? '—',
    location: textOf(event.location),
  };
  if (start.isDate) {
    const day = dayOf(start);
    // DTEND de día completo es exclusivo: el último día es el anterior.
    const last = addDays(dayOf(end), -1);
    return { ...base, allDay: true, day, endDay: last > day ? last : day, start: null, end: null };
  }
  const from = toInstant(start);
  const to = toInstant(end);
  const day = madridWallClock(from).day;
  const lastDay = madridWallClock(new Date(Math.max(from.getTime(), to.getTime() - 1))).day;
  return { ...base, allDay: false, day, endDay: lastDay, start: from, end: to };
}

/** Ocurrencias que tocan [fromDay, toDay]. Lanza si el texto no es un calendario. */
export function parseCalendar(
  text: string,
  fromDay: string,
  toDay: string,
  options: { selfAddresses?: string[] } = {},
): ParsedCalendar {
  const root = new ICAL.Component(ICAL.parse(text) as unknown[]);
  if (root.name !== 'vcalendar') throw new Error('not a calendar');
  const calName = textOf(root.getFirstPropertyValue('x-wr-calname'));
  // El calendario principal suele llamarse como la cuenta.
  const self = new Set(
    [...(options.selfAddresses ?? []), calName ?? ''].map(asAddress).filter(isAddress),
  );

  const masters: ICAL.Component[] = [];
  const exceptions = new Map<string, ICAL.Component[]>();
  for (const vevent of root.getAllSubcomponents('vevent')) {
    if (!vevent.hasProperty('dtstart')) continue;
    if (vevent.hasProperty('recurrence-id')) {
      const uid = String(vevent.getFirstPropertyValue('uid') ?? '');
      exceptions.set(uid, [...(exceptions.get(uid) ?? []), vevent]);
    } else {
      masters.push(vevent);
    }
  }

  const out: IcsOccurrence[] = [];
  const push = (occurrence: IcsOccurrence | null) => {
    if (!occurrence || out.length >= MAX_OCCURRENCES) return;
    if (occurrence.endDay < fromDay || occurrence.day > toDay) return;
    out.push(occurrence);
  };
  const single = (component: ICAL.Component) => {
    // `exceptions: []` evita que cada evento recorra el calendario entero.
    const event = new ICAL.Event(component, { exceptions: [] });
    push(toOccurrence(event, event.startDate, event.endDate, self));
  };

  const oldest = addDays(fromDay, -LOOKBACK_DAYS);
  // Una excepción puede mover la ocurrencia bastante hacia adelante o hacia atrás.
  const newest = addDays(toDay, 31);

  for (const master of masters) {
    try {
      const uid = String(master.getFirstPropertyValue('uid') ?? '');
      const own = exceptions.get(uid) ?? [];
      exceptions.delete(uid);
      const event = new ICAL.Event(master, { exceptions: own });
      if (!event.isRecurring()) {
        push(toOccurrence(event, event.startDate, event.endDate, self));
        continue;
      }
      const iterator = event.iterator();
      for (let i = 0; i < MAX_ITERATIONS; i++) {
        const next = iterator.next();
        if (!next) break;
        const day = dayOf(next);
        if (day > newest) break;
        if (day < oldest) continue;
        const details = event.getOccurrenceDetails(next);
        push(toOccurrence(details.item, details.startDate, details.endDate, self));
      }
      // Ocurrencias muy antiguas que alguien ha movido a una fecha de ahora.
      for (const component of own) {
        const original = component.getFirstPropertyValue('recurrence-id') as ICAL.Time;
        if (dayOf(original) < oldest) single(component);
      }
    } catch {
      // Un evento mal formado no tira el calendario entero.
    }
  }

  // Excepciones sueltas, sin la serie de la que salen.
  for (const list of exceptions.values()) {
    for (const component of list) {
      try {
        single(component);
      } catch {
        // Igual que arriba.
      }
    }
  }

  return { calName, occurrences: out };
}
