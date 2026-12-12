import 'server-only';

import { lt } from 'drizzle-orm';
import {
  familyCalendars,
  familyEvents,
  familyMembers,
  familyPushLog,
  getDb,
  pushSubscriptions,
} from '@pradomotica/db';
import { getAgenda } from './family-agenda';
import { buildAgenda } from './family-agenda-merge';
import { getExternalOccurrences } from './family-calendars';
import { listFamilyEvents } from './family-events';
import { listFamilyMembers } from './family-members';
import { digestDay, digestMessage, dueReminders, reminderMessage } from './family-reminder-logic';
import { addDays, madridDate } from './madrid-time';
import { sendPushToHousehold } from './push';

const KEEP_LOG_MS = 40 * 24 * 60 * 60_000;

const holder = globalThis as unknown as { familyLogPrunedOn?: string };

/** Hogares con algo que anunciar o algún calendario que mantener al día. */
async function familyHouseholds(): Promise<string[]> {
  const db = getDb();
  const rows = await Promise.all([
    db.selectDistinct({ id: familyEvents.householdId }).from(familyEvents),
    db.selectDistinct({ id: familyMembers.householdId }).from(familyMembers),
    db.selectDistinct({ id: familyCalendars.householdId }).from(familyCalendars),
  ]);
  return [...new Set(rows.flat().map((r) => r.id))];
}

/**
 * Apunta el aviso antes de mandarlo y sólo sigue quien ha escrito la fila: así
 * sale una vez aunque dos pasadas se pisen o la app se reinicie en la ventana.
 */
async function claim(householdId: string, key: string): Promise<boolean> {
  const rows = await getDb()
    .insert(familyPushLog)
    .values({ householdId, key })
    .onConflictDoNothing()
    .returning({ key: familyPushLog.key });
  return rows.length > 0;
}

async function remind(householdId: string, now: Date): Promise<number> {
  const events = (await listFamilyEvents(householdId)).filter((e) => !e.allDay && e.remindMinutes !== null);
  const digest = digestDay(now);
  if (events.length === 0 && !digest) return 0;

  const members = await listFamilyMembers(householdId);
  const names = new Map(members.map((m) => [m.id, m.name]));
  let sent = 0;

  if (digest) {
    const message = digestMessage(await getAgenda(householdId, digest, digest), names);
    if (message && (await claim(householdId, `digest:${digest}`))) {
      await sendPushToHousehold(householdId, message, 'family');
      sent++;
    }
  }

  if (events.length > 0) {
    // Dos días por delante cubren el aviso más largo (un día antes).
    const today = madridDate(now);
    const upcoming = buildAgenda({
      members: members.map((m) => ({ id: m.id, name: m.name, color: m.color, birthDate: null })),
      events,
      external: [],
      fromDay: today,
      toDay: addDays(today, 2),
    });
    const offsets = new Map(events.map((e) => [e.id, e.remindMinutes!]));
    for (const reminder of dueReminders(upcoming, offsets, now)) {
      if (!(await claim(householdId, reminder.key))) continue;
      await sendPushToHousehold(householdId, reminderMessage(reminder, names, now), 'family');
      sent++;
    }
  }

  return sent;
}

/** Descarga lo que esté caducado para que nadie espere al abrir la agenda. */
async function warmFeeds(householdId: string, now: Date): Promise<void> {
  const today = madridDate(now);
  await getExternalOccurrences(householdId, today, addDays(today, 60), ['calendar', 'football']);
}

export async function runFamilyReminderTick(now = new Date()): Promise<{ sent: number }> {
  const db = getDb();
  const today = madridDate(now);
  if (holder.familyLogPrunedOn !== today) {
    await db.delete(familyPushLog).where(lt(familyPushLog.sentAt, new Date(now.getTime() - KEEP_LOG_MS)));
    holder.familyLogPrunedOn = today;
  }

  const households = await familyHouseholds();
  if (households.length === 0) return { sent: 0 };
  // Sin nadie suscrito no se reclama nada: sólo se mantienen los calendarios.
  const [subscriber] = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).limit(1);

  let sent = 0;
  for (const householdId of households) {
    try {
      await warmFeeds(householdId, now);
      if (subscriber) sent += await remind(householdId, now);
    } catch (err) {
      // Un hogar con un dato roto no deja sin avisos a los demás.
      console.error('[family] reminder tick failed:', err instanceof Error ? err.message : err);
    }
  }
  return { sent };
}
