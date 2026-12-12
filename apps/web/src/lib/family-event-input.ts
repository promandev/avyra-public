/**
 * Validación y normalización del formulario de un evento. Pura: devuelve el
 * evento listo para guardar (instantes UTC, regla de repetición) o un código de
 * error que la pantalla traduce.
 */

import { z } from 'zod';
import { EVENT_CATEGORIES, REMIND_OPTIONS, type EventCategory } from './family-types.ts';
import { addDays, isDayString, madridInstant } from './madrid-time.ts';
import { alignToWeekday, buildRRule, diffDays, type Repeat } from './family-recurrence.ts';

const day = z.string().refine(isDayString, 'invalid_date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid_time');
/** '' (un campo vacío del formulario) cuenta como ausente. */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const schema = z.object({
  title: z.string().trim().min(1, 'title_required').max(120, 'title_too_long'),
  category: z.enum(EVENT_CATEGORIES),
  memberIds: z.array(z.string().min(1)).max(20).default([]),
  allDay: z.boolean(),
  startDate: day,
  endDate: z.preprocess(blankToUndefined, day.optional()),
  startTime: z.preprocess(blankToUndefined, time.optional()),
  endTime: z.preprocess(blankToUndefined, time.optional()),
  location: z.string().trim().max(120, 'location_too_long').optional(),
  notes: z.string().trim().max(1000, 'notes_too_long').optional(),
  repeat: z
    .object({
      freq: z.enum(['none', 'weekly', 'monthly', 'yearly']),
      weekdays: z.array(z.number().int().min(0).max(6)).default([]),
      until: z.preprocess(blankToUndefined, day.nullish()),
    })
    .default({ freq: 'none', weekdays: [], until: null }),
  remindMinutes: z
    .number()
    .nullish()
    .refine((v) => v == null || (REMIND_OPTIONS as readonly number[]).includes(v), 'invalid_reminder'),
});

export interface NormalizedEvent {
  title: string;
  category: EventCategory;
  memberIds: string[];
  allDay: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  startDate: string | null;
  endDate: string | null;
  location: string | null;
  notes: string | null;
  rrule: string | null;
  remindMinutes: number | null;
}

export type EventInputError =
  | 'title_required'
  | 'title_too_long'
  | 'location_too_long'
  | 'notes_too_long'
  | 'invalid_date'
  | 'invalid_time'
  | 'invalid_reminder'
  | 'time_required'
  | 'end_before_start'
  | 'weekdays_required'
  | 'until_before_start'
  | 'invalid';

export type EventInputResult =
  | { ok: true; value: NormalizedEvent }
  | { ok: false; error: EventInputError };

const ERRORS = new Set<string>([
  'title_required',
  'title_too_long',
  'location_too_long',
  'notes_too_long',
  'invalid_date',
  'invalid_time',
  'invalid_reminder',
]);

const hm = (t: string): [number, number] => [Number(t.slice(0, 2)), Number(t.slice(3, 5))];
const orNull = (s: string | undefined) => (s && s.length > 0 ? s : null);

export function parseEventInput(raw: unknown): EventInputResult {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const code = parsed.error.issues.map((i) => i.message).find((m) => ERRORS.has(m));
    return { ok: false, error: (code as EventInputError | undefined) ?? 'invalid' };
  }
  const v = parsed.data;

  let startDate = v.startDate;
  let endDate = v.endDate ?? v.startDate;
  if (endDate < startDate) return { ok: false, error: 'end_before_start' };

  // Con repetición semanal, el primer día es el primer día elegido desde la fecha
  // dada: así la serie arranca en una ocurrencia real, no en un día que no toca.
  let repeat: Repeat | null = null;
  if (v.repeat.freq === 'weekly') {
    if (v.repeat.weekdays.length === 0) return { ok: false, error: 'weekdays_required' };
    const aligned = alignToWeekday(startDate, v.repeat.weekdays);
    const shift = diffDays(startDate, aligned);
    startDate = aligned;
    endDate = addDays(endDate, shift);
    repeat = { freq: 'weekly', weekdays: v.repeat.weekdays, until: v.repeat.until ?? null };
  } else if (v.repeat.freq === 'monthly' || v.repeat.freq === 'yearly') {
    repeat = { freq: v.repeat.freq, until: v.repeat.until ?? null };
  }
  if (repeat?.until && repeat.until < startDate) return { ok: false, error: 'until_before_start' };
  const rrule = repeat ? buildRRule(repeat, startDate) : null;

  const base = {
    title: v.title,
    category: v.category,
    memberIds: [...new Set(v.memberIds)],
    location: orNull(v.location),
    notes: orNull(v.notes),
    rrule,
  };

  if (v.allDay) {
    // El resumen de las 20:00 ya cubre lo de mañana de día completo: sin recordatorio.
    return {
      ok: true,
      value: {
        ...base,
        allDay: true,
        startsAt: null,
        endsAt: null,
        startDate,
        endDate,
        remindMinutes: null,
      },
    };
  }

  if (!v.startTime) return { ok: false, error: 'time_required' };
  const [sh, sm] = hm(v.startTime);
  const startsAt = madridInstant(startDate, sh, sm);
  let endsAt: Date;
  if (v.endTime) {
    const [eh, em] = hm(v.endTime);
    endsAt = madridInstant(endDate, eh, em);
    if (endsAt.getTime() < startsAt.getTime()) return { ok: false, error: 'end_before_start' };
  } else {
    // Sin hora de fin, una hora de duración.
    endsAt = new Date(startsAt.getTime() + 3_600_000);
  }
  return {
    ok: true,
    value: {
      ...base,
      allDay: false,
      startsAt,
      endsAt,
      startDate: null,
      endDate: null,
      remindMinutes: v.remindMinutes ?? null,
    },
  };
}
