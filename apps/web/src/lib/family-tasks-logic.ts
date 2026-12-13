/**
 * Qué tareas tocan un día. Lógica pura: no sabe de base de datos ni de quién
 * marca la tarea, sólo de calendario y de las filas de «hecha ese día».
 */

import { z } from 'zod';
import { weekdayOf } from './family-recurrence.ts';
import { TASK_SCHEDULES, type TaskSchedule } from './family-types.ts';
import { isDayString } from './madrid-time.ts';

export interface TaskRow {
  id: string;
  title: string;
  emoji: string | null;
  memberId: string | null;
  schedule: TaskSchedule;
  /** 0 = lunes … 6 = domingo. */
  weekdays: number[];
  dueDate: string | null;
  /** Se añadió desde una pantalla: desde ella se puede borrar. */
  removable?: boolean;
}

export interface CompletionRow {
  taskId: string;
  day: string;
}

export interface TaskForDay {
  task: TaskRow;
  done: boolean;
  /** Puntual con fecha límite ya pasada y sin hacer. */
  overdue: boolean;
}

/**
 * - Diaria: toca todos los días. Semanal: los días elegidos. Se marcan por día.
 * - Puntual: sale desde su fecha límite (o siempre, sin fecha) hasta que se hace.
 *   Una vez hecha sólo aparece, marcada, el día en que se hizo.
 */
export function tasksForDay(tasks: TaskRow[], completions: CompletionRow[], day: string): TaskForDay[] {
  const doneOn = new Set(completions.filter((c) => c.day === day).map((c) => c.taskId));
  // Una puntual cuenta como hecha por una finalización de ese día o anterior: mirar
  // un día pasado no debe verla hecha por algo que ocurrió después.
  const doneEver = new Set(completions.filter((c) => c.day <= day).map((c) => c.taskId));
  const out: TaskForDay[] = [];

  for (const task of tasks) {
    if (task.schedule === 'daily') {
      out.push({ task, done: doneOn.has(task.id), overdue: false });
    } else if (task.schedule === 'weekly') {
      if (task.weekdays.includes(weekdayOf(day))) out.push({ task, done: doneOn.has(task.id), overdue: false });
    } else if (doneEver.has(task.id)) {
      if (doneOn.has(task.id)) out.push({ task, done: true, overdue: false });
    } else if (task.dueDate == null || task.dueDate <= day) {
      out.push({ task, done: false, overdue: task.dueDate != null && task.dueDate < day });
    }
  }
  return out;
}

export interface TaskGroup {
  /** null = sin asignar («Cualquiera»). */
  memberId: string | null;
  items: TaskForDay[];
}

/** Agrupa por persona en el orden dado; las sin asignar van en su propio grupo, al final. */
export function groupTasksByMember(items: TaskForDay[], memberOrder: string[]): TaskGroup[] {
  const groups = new Map<string | null, TaskForDay[]>();
  for (const it of items) {
    const key = it.task.memberId && memberOrder.includes(it.task.memberId) ? it.task.memberId : null;
    const list = groups.get(key);
    if (list) list.push(it);
    else groups.set(key, [it]);
  }
  const rank = (it: TaskForDay) => (it.done ? 1 : 0) + (it.overdue ? -1 : 0);
  const out: TaskGroup[] = [];
  for (const id of [...memberOrder, null]) {
    const list = groups.get(id);
    if (!list) continue;
    // Las atrasadas primero, las hechas al final; el resto mantiene su orden.
    out.push({ memberId: id, items: [...list].sort((a, b) => rank(a) - rank(b)) });
  }
  return out;
}

// ---------- Validación del formulario -------------------------------------


const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const taskSchema = z.object({
  title: z.string().trim().min(1, 'title_required').max(80, 'title_too_long'),
  emoji: z.preprocess(blank, z.string().trim().max(8, 'emoji_too_long').optional()),
  memberId: z.preprocess(blank, z.string().min(1).optional()),
  schedule: z.enum(TASK_SCHEDULES),
  weekdays: z.array(z.number().int().min(0).max(6)).default([]),
  dueDate: z.preprocess(blank, z.string().refine(isDayString, 'invalid_date').optional()),
});

export interface NormalizedTask {
  title: string;
  emoji: string | null;
  memberId: string | null;
  schedule: TaskSchedule;
  weekdays: number[];
  dueDate: string | null;
}

export type TaskInputError = 'title_required' | 'title_too_long' | 'emoji_too_long' | 'invalid_date' | 'weekdays_required' | 'invalid';

export type TaskInputResult = { ok: true; value: NormalizedTask } | { ok: false; error: TaskInputError };

const TASK_ERRORS = new Set(['title_required', 'title_too_long', 'emoji_too_long', 'invalid_date']);

export function parseTaskInput(raw: unknown): TaskInputResult {
  const parsed = taskSchema.safeParse(raw);
  if (!parsed.success) {
    const code = parsed.error.issues.map((i) => i.message).find((m) => TASK_ERRORS.has(m));
    return { ok: false, error: (code as TaskInputError | undefined) ?? 'invalid' };
  }
  const v = parsed.data;
  if (v.schedule === 'weekly' && v.weekdays.length === 0) return { ok: false, error: 'weekdays_required' };
  return {
    ok: true,
    value: {
      title: v.title,
      emoji: v.emoji ?? null,
      memberId: v.memberId ?? null,
      schedule: v.schedule,
      // Los días sólo importan en las semanales y la fecha límite sólo en las puntuales.
      weekdays: v.schedule === 'weekly' ? [...new Set(v.weekdays)].sort((a, b) => a - b) : [],
      dueDate: v.schedule === 'once' ? (v.dueDate ?? null) : null,
    },
  };
}
