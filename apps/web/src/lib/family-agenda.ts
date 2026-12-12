import 'server-only';

import { buildAgenda } from './family-agenda-merge';
import { getExternalOccurrences } from './family-calendars';
import { loadAgendaEvents } from './family-events';
import { listFamilyMembers } from './family-members';
import type { AgendaEntry } from './family-types';

export interface AgendaOptions {
  /** Incluir también los partidos (la vista de semana). */
  matches?: boolean;
}

/**
 * Única lectura de agenda del hogar: la usan la app (60 días), el kiosco (hoy y
 * mañana, y la semana) y el resumen de las 20:00.
 */
export async function getAgenda(
  householdId: string,
  fromDay: string,
  toDay: string,
  options: AgendaOptions = {},
): Promise<AgendaEntry[]> {
  const [members, events, external] = await Promise.all([
    listFamilyMembers(householdId),
    loadAgendaEvents(householdId),
    getExternalOccurrences(householdId, fromDay, toDay, options.matches ? ['calendar', 'football'] : ['calendar']),
  ]);
  return buildAgenda({
    members: members.map((m) => ({ id: m.id, name: m.name, color: m.color, birthDate: m.birthDate })),
    events,
    external,
    fromDay,
    toDay,
  });
}
