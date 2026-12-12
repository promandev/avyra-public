import 'server-only';

import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { familyMembers, getDb, householdMembers, users, type FamilyMember } from '@pradomotica/db';
import { isUniqueViolation } from './pg-errors';
import { MEMBER_COLORS, MEMBER_KINDS } from './family-types';
import { newId } from './id';
import { isDayString } from './madrid-time';

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const memberSchema = z.object({
  name: z.string().trim().min(1, 'name_required').max(40, 'name_too_long'),
  kind: z.enum(MEMBER_KINDS),
  color: z.enum(MEMBER_COLORS),
  emoji: z.preprocess(blank, z.string().trim().max(8, 'emoji_too_long').optional()),
  // Se admite una fecha futura: la del bebé que está a punto de nacer.
  birthDate: z.preprocess(blank, z.string().refine(isDayString, 'invalid_date').optional()),
  userId: z.preprocess(blank, z.string().min(1).optional()),
});

export type MemberError =
  | 'name_required'
  | 'name_too_long'
  | 'emoji_too_long'
  | 'invalid_date'
  | 'user_not_member'
  | 'user_linked'
  | 'not_found'
  | 'invalid';

export type MemberResult = { ok: true; member: FamilyMember } | { ok: false; error: MemberError };

const MEMBER_ERRORS = new Set(['name_required', 'name_too_long', 'emoji_too_long', 'invalid_date']);

export async function listFamilyMembers(householdId: string): Promise<FamilyMember[]> {
  return getDb()
    .select()
    .from(familyMembers)
    .where(eq(familyMembers.householdId, householdId))
    .orderBy(asc(familyMembers.sortOrder), asc(familyMembers.createdAt));
}

/** Usuarios del hogar, para enlazar una persona con su cuenta. */
export async function listLinkableUsers(householdId: string): Promise<{ id: string; name: string }[]> {
  const rows = await getDb()
    .select({ id: users.id, name: users.displayName, email: users.email })
    .from(householdMembers)
    .innerJoin(users, eq(users.id, householdMembers.userId))
    .where(eq(householdMembers.householdId, householdId));
  return rows.map((r) => ({ id: r.id, name: r.name || r.email }));
}

/** El usuario enlazado debe pertenecer al mismo hogar. */
async function userBelongsToHousehold(householdId: string, userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ userId: householdMembers.userId })
    .from(householdMembers)
    .where(and(eq(householdMembers.householdId, householdId), eq(householdMembers.userId, userId)))
    .limit(1);
  return Boolean(row);
}

function parse(raw: unknown) {
  const parsed = memberSchema.safeParse(raw);
  if (!parsed.success) {
    const code = parsed.error.issues.map((i) => i.message).find((m) => MEMBER_ERRORS.has(m));
    return { ok: false as const, error: (code as MemberError | undefined) ?? ('invalid' as const) };
  }
  return { ok: true as const, data: parsed.data };
}

export async function createFamilyMember(householdId: string, raw: unknown): Promise<MemberResult> {
  const p = parse(raw);
  if (!p.ok) return p;
  const v = p.data;
  if (v.userId && !(await userBelongsToHousehold(householdId, v.userId))) {
    return { ok: false, error: 'user_not_member' };
  }
  const db = getDb();
  const existing = await db
    .select({ sortOrder: familyMembers.sortOrder })
    .from(familyMembers)
    .where(eq(familyMembers.householdId, householdId));
  const sortOrder = existing.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
  try {
    const [member] = await db
      .insert(familyMembers)
      .values({
        id: newId(),
        householdId,
        name: v.name,
        kind: v.kind,
        color: v.color,
        emoji: v.emoji ?? null,
        birthDate: v.birthDate ?? null,
        userId: v.userId ?? null,
        sortOrder,
      })
      .returning();
    return { ok: true, member: member! };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: 'user_linked' };
    throw err;
  }
}

export async function updateFamilyMember(
  householdId: string,
  memberId: string,
  raw: unknown,
): Promise<MemberResult> {
  const p = parse(raw);
  if (!p.ok) return p;
  const v = p.data;
  if (v.userId && !(await userBelongsToHousehold(householdId, v.userId))) {
    return { ok: false, error: 'user_not_member' };
  }
  try {
    const [member] = await getDb()
      .update(familyMembers)
      .set({
        name: v.name,
        kind: v.kind,
        color: v.color,
        emoji: v.emoji ?? null,
        birthDate: v.birthDate ?? null,
        userId: v.userId ?? null,
        updatedAt: new Date(),
      })
      // household_id en el WHERE: un id de otro hogar no encuentra nada.
      .where(and(eq(familyMembers.id, memberId), eq(familyMembers.householdId, householdId)))
      .returning();
    return member ? { ok: true, member } : { ok: false, error: 'not_found' };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: 'user_linked' };
    throw err;
  }
}

/** Eventos y tareas se quedan; la FK los suelta de esta persona (events: cascade de la unión). */
export async function deleteFamilyMember(householdId: string, memberId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyMembers)
    .where(and(eq(familyMembers.id, memberId), eq(familyMembers.householdId, householdId)))
    .returning({ id: familyMembers.id });
  return rows.length > 0;
}

/** Guarda el orden dado; los ids que no son del hogar se ignoran. */
export async function reorderFamilyMembers(householdId: string, orderedIds: string[]): Promise<void> {
  const db = getDb();
  const valid = await db
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.householdId, householdId), inArray(familyMembers.id, orderedIds)));
  const ok = new Set(valid.map((r) => r.id));
  await db.transaction(async (tx) => {
    let i = 0;
    for (const id of orderedIds) {
      if (!ok.has(id)) continue;
      await tx
        .update(familyMembers)
        .set({ sortOrder: i++ })
        .where(and(eq(familyMembers.id, id), eq(familyMembers.householdId, householdId)));
    }
  });
}
