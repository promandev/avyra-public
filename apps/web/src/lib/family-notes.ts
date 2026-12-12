import 'server-only';

import { and, desc, eq } from 'drizzle-orm';
import { familyNotes, getDb, users, type FamilyNote } from '@pradomotica/db';
import { sortNotes, validateNote, type NoteError } from './family-notes-logic';
import type { FamilyActor } from './family-types';
import { newId } from './id';

export type NoteResult = { ok: true; note: FamilyNote } | { ok: false; error: NoteError | 'not_found' };

/** Nombre que se guarda como autor: el del usuario o el de la pantalla de kiosco. */
async function authorName(actor: FamilyActor): Promise<string> {
  if (actor.kind === 'kiosk') return actor.name;
  const [u] = await getDb()
    .select({ displayName: users.displayName, email: users.email })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);
  return u?.displayName?.trim() || u?.email.split('@')[0] || '—';
}

export async function listFamilyNotes(householdId: string): Promise<FamilyNote[]> {
  const rows = await getDb()
    .select()
    .from(familyNotes)
    .where(eq(familyNotes.householdId, householdId))
    .orderBy(desc(familyNotes.createdAt));
  return sortNotes(rows);
}

export async function addFamilyNote(
  householdId: string,
  actor: FamilyActor,
  body: unknown,
  color: unknown,
): Promise<NoteResult> {
  const v = validateNote(body, color);
  if (!v.ok) return v;
  const [note] = await getDb()
    .insert(familyNotes)
    .values({
      id: newId(),
      householdId,
      body: v.body,
      color: v.color,
      authorUserId: actor.kind === 'user' ? actor.userId : null,
      authorKioskId: actor.kind === 'kiosk' ? actor.deviceId : null,
      authorName: await authorName(actor),
    })
    .returning();
  return { ok: true, note: note! };
}

export async function updateFamilyNote(
  householdId: string,
  noteId: string,
  body: unknown,
  color: unknown,
): Promise<NoteResult> {
  const v = validateNote(body, color);
  if (!v.ok) return v;
  const [note] = await getDb()
    .update(familyNotes)
    .set({ body: v.body, color: v.color, updatedAt: new Date() })
    .where(and(eq(familyNotes.id, noteId), eq(familyNotes.householdId, householdId)))
    .returning();
  return note ? { ok: true, note } : { ok: false, error: 'not_found' };
}

export async function setNotePinned(householdId: string, noteId: string, pinned: boolean): Promise<boolean> {
  const rows = await getDb()
    .update(familyNotes)
    .set({ pinned, updatedAt: new Date() })
    .where(and(eq(familyNotes.id, noteId), eq(familyNotes.householdId, householdId)))
    .returning({ id: familyNotes.id });
  return rows.length > 0;
}

export async function deleteFamilyNote(householdId: string, noteId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyNotes)
    .where(and(eq(familyNotes.id, noteId), eq(familyNotes.householdId, householdId)))
    .returning({ id: familyNotes.id });
  return rows.length > 0;
}
