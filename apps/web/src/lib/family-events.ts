import 'server-only';

import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  familyEventMembers,
  familyEvents,
  familyMembers,
  getDb,
  type FamilyEvent,
} from '@pradomotica/db';
import type { NormalizedEvent } from './family-event-input';
import type { AgendaEventRow } from './family-agenda-merge';
import type { FamilyActor } from './family-types';
import { newId } from './id';
import { isDayString } from './madrid-time';

export type EventWriteResult = { ok: true; id: string } | { ok: false; error: 'not_found' | 'invalid_members' };

/** Sólo cuentan los ids de personas que son de este hogar. */
async function householdMemberIds(householdId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.householdId, householdId), inArray(familyMembers.id, ids)));
  return rows.map((r) => r.id);
}

export async function createFamilyEvent(
  householdId: string,
  actor: FamilyActor,
  input: NormalizedEvent,
): Promise<EventWriteResult> {
  const memberIds = await householdMemberIds(householdId, input.memberIds);
  if (memberIds.length !== input.memberIds.length) return { ok: false, error: 'invalid_members' };
  const id = newId();
  await getDb().transaction(async (tx) => {
    await tx.insert(familyEvents).values({
      id,
      householdId,
      title: input.title,
      category: input.category,
      allDay: input.allDay,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      startDate: input.startDate,
      endDate: input.endDate,
      location: input.location,
      notes: input.notes,
      rrule: input.rrule,
      remindMinutes: input.remindMinutes,
      createdByUserId: actor.kind === 'user' ? actor.userId : null,
      createdByKioskId: actor.kind === 'kiosk' ? actor.deviceId : null,
    });
    if (memberIds.length > 0) {
      await tx.insert(familyEventMembers).values(memberIds.map((memberId) => ({ eventId: id, memberId })));
    }
  });
  return { ok: true, id };
}

/**
 * Edita una serie entera. `exdates` no se toca: las ocurrencias canceladas siguen
 * canceladas aunque se cambie el título, la hora o los días.
 */
export async function updateFamilyEvent(
  householdId: string,
  eventId: string,
  input: NormalizedEvent,
): Promise<EventWriteResult> {
  const memberIds = await householdMemberIds(householdId, input.memberIds);
  if (memberIds.length !== input.memberIds.length) return { ok: false, error: 'invalid_members' };
  let found = false;
  await getDb().transaction(async (tx) => {
    const rows = await tx
      .update(familyEvents)
      .set({
        title: input.title,
        category: input.category,
        allDay: input.allDay,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        startDate: input.startDate,
        endDate: input.endDate,
        location: input.location,
        notes: input.notes,
        rrule: input.rrule,
        remindMinutes: input.remindMinutes,
        updatedAt: new Date(),
      })
      .where(and(eq(familyEvents.id, eventId), eq(familyEvents.householdId, householdId)))
      .returning({ id: familyEvents.id });
    if (rows.length === 0) return;
    found = true;
    await tx.delete(familyEventMembers).where(eq(familyEventMembers.eventId, eventId));
    if (memberIds.length > 0) {
      await tx.insert(familyEventMembers).values(memberIds.map((memberId) => ({ eventId, memberId })));
    }
  });
  return found ? { ok: true, id: eventId } : { ok: false, error: 'not_found' };
}

export async function deleteFamilyEvent(householdId: string, eventId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyEvents)
    .where(and(eq(familyEvents.id, eventId), eq(familyEvents.householdId, householdId)))
    .returning({ id: familyEvents.id });
  return rows.length > 0;
}

/**
 * Borrado desde una pantalla: sólo lo que se añadió desde una. Si en Avyra se
 * convirtió después en una serie, tampoco.
 */
export async function deleteKioskEvent(householdId: string, eventId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyEvents)
    .where(
      and(
        eq(familyEvents.id, eventId),
        eq(familyEvents.householdId, householdId),
        isNotNull(familyEvents.createdByKioskId),
        isNull(familyEvents.rrule),
      ),
    )
    .returning({ id: familyEvents.id });
  return rows.length > 0;
}

/**
 * Cancela una sola ocurrencia de un evento que se repite, guardando su día en
 * `exdates`. En un evento que no se repite no hace nada (se borra entero).
 */
export async function cancelEventOccurrence(
  householdId: string,
  eventId: string,
  day: string,
): Promise<boolean> {
  if (!isDayString(day)) return false;
  const rows = await getDb()
    .update(familyEvents)
    .set({
      exdates: sql`CASE WHEN ${day}::date = ANY(${familyEvents.exdates}) THEN ${familyEvents.exdates}
                        ELSE array_append(${familyEvents.exdates}, ${day}::date) END`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(familyEvents.id, eventId),
        eq(familyEvents.householdId, householdId),
        sql`${familyEvents.rrule} IS NOT NULL`,
      ),
    )
    .returning({ id: familyEvents.id });
  return rows.length > 0;
}

/** Eventos del hogar, enteros y con sus personas: para la agenda y para editarlos. */
export async function listFamilyEvents(
  householdId: string,
): Promise<(FamilyEvent & { memberIds: string[] })[]> {
  const db = getDb();
  const events = await db
    .select()
    .from(familyEvents)
    .where(eq(familyEvents.householdId, householdId))
    .orderBy(asc(familyEvents.createdAt));
  if (events.length === 0) return [];
  const links = await db
    .select()
    .from(familyEventMembers)
    .where(inArray(familyEventMembers.eventId, events.map((e) => e.id)));
  const byEvent = new Map<string, string[]>();
  for (const l of links) byEvent.set(l.eventId, [...(byEvent.get(l.eventId) ?? []), l.memberId]);
  return events.map((e) => ({ ...e, memberIds: byEvent.get(e.id) ?? [] }));
}

export const loadAgendaEvents = (householdId: string): Promise<AgendaEventRow[]> => listFamilyEvents(householdId);
