import 'server-only';

import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  familyMembers,
  familyTaskCompletions,
  familyTasks,
  getDb,
  type FamilyTask,
} from '@pradomotica/db';
import {
  groupTasksByMember,
  tasksForDay,
  type NormalizedTask,
  type TaskGroup,
  type TaskRow,
} from './family-tasks-logic';
import type { FamilyActor } from './family-types';
import { newId } from './id';

export type TaskWriteResult = { ok: true; id: string } | { ok: false; error: 'not_found' | 'invalid_member' };

const toRow = (t: FamilyTask): TaskRow => ({
  id: t.id,
  title: t.title,
  emoji: t.emoji,
  memberId: t.memberId,
  schedule: t.schedule,
  weekdays: t.weekdays,
  dueDate: t.dueDate,
  ...(t.createdByKioskId ? { removable: true } : {}),
});

async function memberInHousehold(householdId: string, memberId: string | null): Promise<boolean> {
  if (!memberId) return true;
  const [row] = await getDb()
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.id, memberId), eq(familyMembers.householdId, householdId)))
    .limit(1);
  return Boolean(row);
}

export async function listFamilyTasks(householdId: string): Promise<FamilyTask[]> {
  return getDb()
    .select()
    .from(familyTasks)
    .where(eq(familyTasks.householdId, householdId))
    .orderBy(asc(familyTasks.createdAt));
}

export async function createFamilyTask(
  householdId: string,
  actor: FamilyActor,
  input: NormalizedTask,
): Promise<TaskWriteResult> {
  if (!(await memberInHousehold(householdId, input.memberId))) return { ok: false, error: 'invalid_member' };
  const id = newId();
  await getDb().insert(familyTasks).values({
    id,
    householdId,
    title: input.title,
    emoji: input.emoji,
    memberId: input.memberId,
    schedule: input.schedule,
    weekdays: input.weekdays,
    dueDate: input.dueDate,
    createdByUserId: actor.kind === 'user' ? actor.userId : null,
    createdByKioskId: actor.kind === 'kiosk' ? actor.deviceId : null,
  });
  return { ok: true, id };
}

export async function updateFamilyTask(
  householdId: string,
  taskId: string,
  input: NormalizedTask,
): Promise<TaskWriteResult> {
  if (!(await memberInHousehold(householdId, input.memberId))) return { ok: false, error: 'invalid_member' };
  const rows = await getDb()
    .update(familyTasks)
    .set({
      title: input.title,
      emoji: input.emoji,
      memberId: input.memberId,
      schedule: input.schedule,
      weekdays: input.weekdays,
      dueDate: input.dueDate,
      updatedAt: new Date(),
    })
    .where(and(eq(familyTasks.id, taskId), eq(familyTasks.householdId, householdId)))
    .returning({ id: familyTasks.id });
  return rows.length > 0 ? { ok: true, id: taskId } : { ok: false, error: 'not_found' };
}

export async function deleteFamilyTask(householdId: string, taskId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyTasks)
    .where(and(eq(familyTasks.id, taskId), eq(familyTasks.householdId, householdId)))
    .returning({ id: familyTasks.id });
  return rows.length > 0;
}

/** Borrado desde una pantalla: sólo las que se añadieron desde una. */
export async function deleteKioskTask(householdId: string, taskId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyTasks)
    .where(
      and(eq(familyTasks.id, taskId), eq(familyTasks.householdId, householdId), isNotNull(familyTasks.createdByKioskId)),
    )
    .returning({ id: familyTasks.id });
  return rows.length > 0;
}

/**
 * Marca o desmarca una tarea. Una recurrente se marca por día; una puntual queda
 * hecha mientras exista alguna fila, así que deshacerla las borra todas.
 * Devuelve false si la tarea no es de este hogar.
 */
export async function setTaskDone(
  householdId: string,
  actor: FamilyActor,
  taskId: string,
  day: string,
  done: boolean,
): Promise<boolean> {
  const db = getDb();
  const [task] = await db
    .select({ id: familyTasks.id, schedule: familyTasks.schedule })
    .from(familyTasks)
    .where(and(eq(familyTasks.id, taskId), eq(familyTasks.householdId, householdId)))
    .limit(1);
  if (!task) return false;

  if (done) {
    await db
      .insert(familyTaskCompletions)
      .values({
        taskId,
        day,
        byUserId: actor.kind === 'user' ? actor.userId : null,
        byKioskId: actor.kind === 'kiosk' ? actor.deviceId : null,
      })
      .onConflictDoNothing();
  } else if (task.schedule === 'once') {
    await db.delete(familyTaskCompletions).where(eq(familyTaskCompletions.taskId, taskId));
  } else {
    await db
      .delete(familyTaskCompletions)
      .where(and(eq(familyTaskCompletions.taskId, taskId), eq(familyTaskCompletions.day, day)));
  }
  return true;
}

/** Las que siguen vivas: una puntual hecha antes de `day` ya no vuelve a salir. */
export async function listActiveTasks(householdId: string, day: string): Promise<FamilyTask[]> {
  const [tasks, finished] = await Promise.all([
    listFamilyTasks(householdId),
    getDb()
      .select({ taskId: familyTaskCompletions.taskId })
      .from(familyTaskCompletions)
      .innerJoin(familyTasks, eq(familyTasks.id, familyTaskCompletions.taskId))
      .where(
        and(
          eq(familyTasks.householdId, householdId),
          eq(familyTasks.schedule, 'once'),
          sql`${familyTaskCompletions.day} < ${day}::date`,
        ),
      ),
  ]);
  const gone = new Set(finished.map((f) => f.taskId));
  return tasks.filter((t) => !gone.has(t.id));
}

/** Tareas de un día, agrupadas por persona (en el orden de las personas). */
export async function getTasksForDay(
  householdId: string,
  day: string,
  memberOrder: string[],
): Promise<TaskGroup[]> {
  const db = getDb();
  const tasks = await listFamilyTasks(householdId);
  if (tasks.length === 0) return [];
  const completions = await db
    .select({
      taskId: familyTaskCompletions.taskId,
      day: familyTaskCompletions.day,
    })
    .from(familyTaskCompletions)
    .where(
      and(
        inArray(familyTaskCompletions.taskId, tasks.map((t) => t.id)),
        // De las recurrentes sólo importa el día; de las puntuales, cualquiera.
        or(
          eq(familyTaskCompletions.day, day),
          sql`${familyTaskCompletions.taskId} IN (SELECT id FROM family_tasks WHERE schedule = 'once')`,
        ),
      ),
    );
  return groupTasksByMember(tasksForDay(tasks.map(toRow), completions, day), memberOrder);
}
