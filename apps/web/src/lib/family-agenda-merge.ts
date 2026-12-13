/**
 * Mezcla pura de la agenda: eventos propios (expandidos y sin las ocurrencias
 * canceladas), cumpleaños derivados y entradas de calendarios externos o partidos.
 * El acceso a la base de datos y a los feeds vive en `family-agenda.ts`; aquí
 * sólo hay datos de entrada y una lista ordenada de salida, fácil de probar.
 */

import { birthdaysBetween } from './family-birthdays.ts';
import { expandSeries } from './family-recurrence.ts';
import {
  FAMILY_COLOR,
  type AgendaEntry,
  type EventCategory,
  type MatchInfo,
} from './family-types.ts';
import { addDays } from './madrid-time.ts';

export interface AgendaMember {
  id: string;
  name: string;
  color: string;
  birthDate: string | null;
}

export interface AgendaEventRow {
  id: string;
  title: string;
  category: EventCategory;
  allDay: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  startDate: string | null;
  endDate: string | null;
  location: string | null;
  rrule: string | null;
  exdates: string[];
  memberIds: string[];
  createdByKioskId?: string | null;
}

/** Una ocurrencia ya expandida de un calendario externo o de un feed de fútbol. */
export interface ExternalOccurrence {
  calendarId: string;
  uid: string;
  kind: 'calendar' | 'match';
  title: string;
  allDay: boolean;
  day: string;
  endDay: string;
  start: Date | null;
  end: Date | null;
  location: string | null;
  color: string;
  /** Persona a la que está ligado el calendario, si hay. */
  memberId: string | null;
  match?: MatchInfo;
}

export interface AgendaInput {
  members: AgendaMember[];
  events: AgendaEventRow[];
  external: ExternalOccurrence[];
  fromDay: string;
  toDay: string;
}

/** Días en [from, to] que cubre una entrada que va de startDay a endDay. */
function coveredDays(startDay: string, endDay: string, fromDay: string, toDay: string): string[] {
  const out: string[] = [];
  let d = startDay < fromDay ? fromDay : startDay;
  const last = endDay > toDay ? toDay : endDay;
  // Tope de seguridad: un evento absurdamente largo no debe generar miles de líneas.
  for (let i = 0; d <= last && i < 62; i++) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function buildAgenda(input: AgendaInput): AgendaEntry[] {
  const { members, events, external, fromDay, toDay } = input;
  const byId = new Map(members.map((m) => [m.id, m]));
  const entries: AgendaEntry[] = [];

  for (const ev of events) {
    const memberIds = ev.memberIds.filter((id) => byId.has(id));
    const color = memberIds.length > 0 ? byId.get(memberIds[0]!)!.color : FAMILY_COLOR;
    const occurrences = expandSeries(
      {
        allDay: ev.allDay,
        startDate: ev.startDate,
        endDate: ev.endDate,
        startsAt: ev.startsAt,
        endsAt: ev.endsAt,
        rrule: ev.rrule,
        exdates: ev.exdates,
      },
      fromDay,
      toDay,
    );
    for (const occ of occurrences) {
      // Un evento de día completo de varios días sale en cada día que cubre.
      const days = ev.allDay ? coveredDays(occ.day, occ.endDay, fromDay, toDay) : [occ.day];
      for (const day of days) {
        entries.push({
          // La clave lleva el día de la ocurrencia: es lo que se cancela.
          key: `event:${ev.id}:${occ.day}:${day}`,
          source: 'event',
          sourceId: ev.id,
          title: ev.title,
          category: ev.category,
          allDay: ev.allDay,
          day,
          startDay: occ.day,
          endDay: occ.endDay,
          start: occ.start,
          end: occ.end,
          memberIds,
          color,
          readOnly: false,
          location: ev.location,
          recurring: ev.rrule != null,
          ...(ev.createdByKioskId && !ev.rrule ? { removable: true } : {}),
        });
      }
    }
  }

  for (const b of birthdaysBetween(members, fromDay, toDay)) {
    entries.push({
      key: `birthday:${b.memberId}:${b.day}`,
      source: 'birthday',
      sourceId: b.memberId,
      title: b.name,
      category: null,
      allDay: true,
      day: b.day,
      startDay: b.day,
      endDay: b.day,
      start: null,
      end: null,
      memberIds: [b.memberId],
      color: byId.get(b.memberId)?.color ?? FAMILY_COLOR,
      readOnly: true,
      location: null,
      recurring: true,
      age: b.age,
    });
  }

  for (const x of external) {
    const memberIds = x.memberId && byId.has(x.memberId) ? [x.memberId] : [];
    const days = x.allDay ? coveredDays(x.day, x.endDay, fromDay, toDay) : [x.day];
    for (const day of days) {
      if (day < fromDay || day > toDay) continue;
      entries.push({
        key: `${x.kind}:${x.calendarId}:${x.uid}:${x.day}:${day}`,
        source: x.kind,
        sourceId: x.calendarId,
        title: x.title,
        category: null,
        allDay: x.allDay,
        day,
        startDay: x.day,
        endDay: x.endDay,
        start: x.start,
        end: x.end,
        memberIds,
        color: x.color,
        readOnly: true,
        location: x.location,
        recurring: false,
        match: x.match,
      });
    }
  }

  return sortAgenda(entries);
}

/** Por día; dentro del día, primero lo de día completo, luego por hora y título. */
export function sortAgenda(entries: AgendaEntry[]): AgendaEntry[] {
  return [...entries].sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    const ta = a.start?.getTime() ?? 0;
    const tb = b.start?.getTime() ?? 0;
    if (ta !== tb) return ta - tb;
    return a.title.localeCompare(b.title, 'es');
  });
}

/**
 * Filtro por persona: lo suyo, lo de toda la familia y lo de su calendario
 * externo ligado. Un calendario sin persona cuenta como de toda la familia.
 */
export function filterAgendaByMember(entries: AgendaEntry[], memberId: string): AgendaEntry[] {
  return entries.filter((e) => e.memberIds.length === 0 || e.memberIds.includes(memberId));
}

export interface AgendaDay {
  day: string;
  entries: AgendaEntry[];
}

/**
 * Agrupa por día en orden. Con `fill` devuelve exactamente ese rango, con los días
 * sin entradas incluidos y sin las entradas que caigan fuera.
 */
export function groupByDay(entries: AgendaEntry[], fill?: { fromDay: string; toDay: string }): AgendaDay[] {
  const map = new Map<string, AgendaEntry[]>();
  if (fill) {
    for (let d = fill.fromDay, i = 0; d <= fill.toDay && i < 400; d = addDays(d, 1), i++) map.set(d, []);
  }
  for (const e of entries) {
    const list = map.get(e.day);
    if (list) list.push(e);
    else if (!fill) map.set(e.day, [e]);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, entries: list }));
}
