import 'server-only';

import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  familyChallengeMarks,
  familyChallenges,
  familyMembers,
  familyRewards,
  getDb,
} from '@pradomotica/db';
import {
  markableInApp,
  markableOnKiosk,
  weekDays,
  type ChallengeRow,
  type Face,
  type MarkRow,
  type NormalizedChallenge,
  type NormalizedReward,
} from './family-challenges-logic';
import type { FamilyActor } from './family-types';
import { newId } from './id';

export type ChallengeWriteResult =
  | { ok: true; id: string }
  | { ok: false; error: 'not_found' | 'invalid_member' };

export type MarkResult = 'ok' | 'not_found' | 'day_not_allowed';

export interface RewardRow {
  memberId: string;
  goal: number;
  prize: string;
}

/** Sólo los niños del hogar tienen retos y premio. */
async function isChild(householdId: string, memberId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(
      and(
        eq(familyMembers.id, memberId),
        eq(familyMembers.householdId, householdId),
        eq(familyMembers.kind, 'child'),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Retos, marcas de esa semana (de lunes a domingo) y premios del hogar. */
export async function getChallengeWeek(
  householdId: string,
  monday: string,
): Promise<{ challenges: ChallengeRow[]; marks: MarkRow[]; rewards: RewardRow[] }> {
  const db = getDb();
  const days = weekDays(monday);
  const [challenges, marks, rewards] = await Promise.all([
    db
      .select({
        id: familyChallenges.id,
        memberId: familyChallenges.memberId,
        title: familyChallenges.title,
        emoji: familyChallenges.emoji,
        weekdays: familyChallenges.weekdays,
      })
      .from(familyChallenges)
      .where(eq(familyChallenges.householdId, householdId))
      .orderBy(asc(familyChallenges.sortOrder), asc(familyChallenges.createdAt)),
    db
      .select({
        challengeId: familyChallengeMarks.challengeId,
        day: familyChallengeMarks.day,
        level: familyChallengeMarks.level,
      })
      .from(familyChallengeMarks)
      .innerJoin(familyChallenges, eq(familyChallenges.id, familyChallengeMarks.challengeId))
      .where(
        and(
          eq(familyChallenges.householdId, householdId),
          gte(familyChallengeMarks.day, days[0]!),
          lte(familyChallengeMarks.day, days[6]!),
        ),
      ),
    db
      .select({ memberId: familyRewards.memberId, goal: familyRewards.goal, prize: familyRewards.prize })
      .from(familyRewards)
      .where(eq(familyRewards.householdId, householdId)),
  ]);
  return { challenges, marks, rewards };
}

export async function createChallenge(
  householdId: string,
  actor: FamilyActor,
  input: NormalizedChallenge,
): Promise<ChallengeWriteResult> {
  if (!(await isChild(householdId, input.memberId))) return { ok: false, error: 'invalid_member' };
  const id = newId();
  await getDb()
    .insert(familyChallenges)
    .values({
      id,
      householdId,
      memberId: input.memberId,
      title: input.title,
      emoji: input.emoji,
      weekdays: input.weekdays,
      createdByUserId: actor.kind === 'user' ? actor.userId : null,
    });
  return { ok: true, id };
}

export async function updateChallenge(
  householdId: string,
  challengeId: string,
  input: NormalizedChallenge,
): Promise<ChallengeWriteResult> {
  if (!(await isChild(householdId, input.memberId))) return { ok: false, error: 'invalid_member' };
  const rows = await getDb()
    .update(familyChallenges)
    .set({
      memberId: input.memberId,
      title: input.title,
      emoji: input.emoji,
      weekdays: input.weekdays,
      updatedAt: new Date(),
    })
    .where(and(eq(familyChallenges.id, challengeId), eq(familyChallenges.householdId, householdId)))
    .returning({ id: familyChallenges.id });
  return rows.length > 0 ? { ok: true, id: challengeId } : { ok: false, error: 'not_found' };
}

export async function deleteChallenge(householdId: string, challengeId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyChallenges)
    .where(and(eq(familyChallenges.id, challengeId), eq(familyChallenges.householdId, householdId)))
    .returning({ id: familyChallenges.id });
  return rows.length > 0;
}

/**
 * Pone (o quita, con `level: null`) la carita de un reto en un día. Qué días se
 * admiten depende de quién marca: el iPad sólo hoy; la app, esta semana y la
 * anterior.
 */
export async function setChallengeMark(
  householdId: string,
  actor: FamilyActor,
  challengeId: string,
  day: string,
  level: Face | null,
  today: string,
): Promise<MarkResult> {
  const db = getDb();
  const [challenge] = await db
    .select({ weekdays: familyChallenges.weekdays })
    .from(familyChallenges)
    .innerJoin(familyMembers, eq(familyMembers.id, familyChallenges.memberId))
    .where(
      and(
        eq(familyChallenges.id, challengeId),
        eq(familyChallenges.householdId, householdId),
        eq(familyMembers.kind, 'child'),
      ),
    )
    .limit(1);
  if (!challenge) return 'not_found';

  const allowed = actor.kind === 'kiosk' ? markableOnKiosk : markableInApp;
  if (!allowed(challenge, day, today)) return 'day_not_allowed';

  if (level === null) {
    await db
      .delete(familyChallengeMarks)
      .where(and(eq(familyChallengeMarks.challengeId, challengeId), eq(familyChallengeMarks.day, day)));
    return 'ok';
  }
  const who = {
    level,
    markedAt: new Date(),
    byUserId: actor.kind === 'user' ? actor.userId : null,
    byKioskId: actor.kind === 'kiosk' ? actor.deviceId : null,
  };
  await db
    .insert(familyChallengeMarks)
    .values({ challengeId, day, ...who })
    .onConflictDoUpdate({ target: [familyChallengeMarks.challengeId, familyChallengeMarks.day], set: who });
  return 'ok';
}

/** `null` quita el premio. Devuelve false si la persona no es un niño del hogar. */
export async function setReward(
  householdId: string,
  memberId: string,
  value: NormalizedReward | null,
): Promise<boolean> {
  if (!(await isChild(householdId, memberId))) return false;
  const db = getDb();
  if (!value) {
    await db.delete(familyRewards).where(eq(familyRewards.memberId, memberId));
    return true;
  }
  const set = { goal: value.goal, prize: value.prize, updatedAt: new Date() };
  await db
    .insert(familyRewards)
    .values({ memberId, householdId, ...set })
    .onConflictDoUpdate({ target: familyRewards.memberId, set });
  return true;
}
