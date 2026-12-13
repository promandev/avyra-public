/**
 * Retos de los niños: semanas de lunes a domingo, qué se puede marcar y cuántas
 * caritas verdes van. Lógica pura: no sabe de base de datos ni de pantallas.
 */

import { z } from 'zod';
import { weekdayOf } from './family-recurrence.ts';
import { addDays } from './madrid-time.ts';

export const FACES = ['green', 'orange', 'red'] as const;
export type Face = (typeof FACES)[number];

export const CHALLENGE_TITLE_MAX = 60;
export const PRIZE_MAX = 80;
export const GOAL_MAX = 200;

export interface ChallengeRow {
  id: string;
  memberId: string;
  title: string;
  emoji: string | null;
  /** 0 = lunes … 6 = domingo. */
  weekdays: number[];
}

export interface MarkRow {
  challengeId: string;
  day: string;
  level: Face;
}

export const isFace = (value: unknown): value is Face => FACES.includes(value as Face);

export const weekStart = (day: string): string => addDays(day, -weekdayOf(day));

export const weekDays = (monday: string): string[] => [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(monday, i));

export const isDue = (challenge: Pick<ChallengeRow, 'weekdays'>, day: string): boolean =>
  challenge.weekdays.includes(weekdayOf(day));

/** Desde el iPad sólo se marca lo de hoy. */
export const markableOnKiosk = (challenge: Pick<ChallengeRow, 'weekdays'>, day: string, today: string): boolean =>
  day === today && isDue(challenge, day);

/** Desde la app, los días que tocan de esta semana y la anterior, nunca el futuro. */
export function markableInApp(challenge: Pick<ChallengeRow, 'weekdays'>, day: string, today: string): boolean {
  return day <= today && day >= addDays(weekStart(today), -7) && isDue(challenge, day);
}

export interface DayCell {
  day: string;
  due: boolean;
  face: Face | null;
}

/** Los siete días de una semana para un reto. Un día que no toca nunca enseña carita. */
export function weekCells(challenge: ChallengeRow, marks: MarkRow[], monday: string): DayCell[] {
  return weekDays(monday).map((day) => {
    const due = isDue(challenge, day);
    const mark = due ? marks.find((m) => m.challengeId === challenge.id && m.day === day) : undefined;
    return { day, due, face: mark?.level ?? null };
  });
}

/** Caritas verdes de la semana: es lo único que suma para el premio. */
export function greenCount(challenges: ChallengeRow[], marks: MarkRow[], monday: string): number {
  return challenges.reduce(
    (total, c) => total + weekCells(c, marks, monday).filter((cell) => cell.face === 'green').length,
    0,
  );
}

export interface ChildBoardData<M> {
  member: M;
  challenges: (ChallengeRow & { cells: DayCell[] })[];
  reward: { goal: number; prize: string } | null;
  /** Caritas verdes de la semana. */
  greens: number;
}

/** Una columna por niño con sus retos de la semana. Los adultos no participan. */
export function childBoards<M extends { id: string; kind: string }>(
  members: M[],
  week: { challenges: ChallengeRow[]; marks: MarkRow[]; rewards: { memberId: string; goal: number; prize: string }[] },
  monday: string,
): ChildBoardData<M>[] {
  return members
    .filter((m) => m.kind === 'child')
    .map((member) => {
      const own = week.challenges.filter((c) => c.memberId === member.id);
      const reward = week.rewards.find((r) => r.memberId === member.id);
      return {
        member,
        challenges: own.map((c) => ({ ...c, cells: weekCells(c, week.marks, monday) })),
        reward: reward ? { goal: reward.goal, prize: reward.prize } : null,
        greens: greenCount(own, week.marks, monday),
      };
    });
}

// ---------- Validación de formularios --------------------------------------

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

export type ChallengeError =
  | 'title_required'
  | 'title_too_long'
  | 'emoji_too_long'
  | 'member_required'
  | 'weekdays_required'
  | 'goal_range'
  | 'prize_too_long'
  | 'invalid';

export interface NormalizedChallenge {
  title: string;
  emoji: string | null;
  memberId: string;
  weekdays: number[];
}

const KNOWN = new Set<ChallengeError>(['title_required', 'title_too_long', 'emoji_too_long', 'member_required']);

const challengeSchema = z.object({
  title: z.string().trim().min(1, 'title_required').max(CHALLENGE_TITLE_MAX, 'title_too_long'),
  emoji: z.preprocess(blank, z.string().trim().max(8, 'emoji_too_long').optional()),
  memberId: z.string({ required_error: 'member_required' }).min(1, 'member_required'),
  weekdays: z.array(z.number().int().min(0).max(6)).default([]),
});

export function parseChallengeInput(
  raw: unknown,
): { ok: true; value: NormalizedChallenge } | { ok: false; error: ChallengeError } {
  const parsed = challengeSchema.safeParse(raw);
  if (!parsed.success) {
    const code = parsed.error.issues.map((i) => i.message as ChallengeError).find((m) => KNOWN.has(m));
    return { ok: false, error: code ?? 'invalid' };
  }
  const v = parsed.data;
  if (v.weekdays.length === 0) return { ok: false, error: 'weekdays_required' };
  return {
    ok: true,
    value: {
      title: v.title,
      emoji: v.emoji ?? null,
      memberId: v.memberId,
      weekdays: [...new Set(v.weekdays)].sort((a, b) => a - b),
    },
  };
}

export interface NormalizedReward {
  goal: number;
  prize: string;
}

/** Meta y premio en blanco = quitar el premio (`value: null`). */
export function parseRewardInput(
  raw: { goal?: unknown; prize?: unknown },
): { ok: true; value: NormalizedReward | null } | { ok: false; error: ChallengeError } {
  const goalText = String(raw.goal ?? '').trim();
  const prize = String(raw.prize ?? '').trim();
  if (!goalText && !prize) return { ok: true, value: null };
  const goal = Number(goalText);
  if (!Number.isInteger(goal) || goal < 1 || goal > GOAL_MAX) return { ok: false, error: 'goal_range' };
  if (prize.length > PRIZE_MAX) return { ok: false, error: 'prize_too_long' };
  return { ok: true, value: { goal, prize } };
}
