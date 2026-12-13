'use server';

/**
 * Acciones de la sección Familia. Cada una vuelve a comprobar sesión, hogar y,
 * donde toca, rol: ocultar un botón no protege nada. El hogar sale siempre de la
 * sesión, nunca del formulario.
 */

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';

import { env } from '@/lib/env';
import { getFamilyAccess, getFamilyManageAccess, type FamilyAccess } from '@/lib/family-access';
import { createFamilyCalendar, deleteFamilyCalendar, updateFamilyCalendar } from '@/lib/family-calendars';
import { createChallenge, deleteChallenge, setChallengeMark, setReward, updateChallenge } from '@/lib/family-challenges';
import { isFace, parseChallengeInput, parseRewardInput } from '@/lib/family-challenges-logic';
import { cancelEventOccurrence, createFamilyEvent, deleteFamilyEvent, updateFamilyEvent } from '@/lib/family-events';
import { parseEventInput } from '@/lib/family-event-input';
import { createFamilyMember, deleteFamilyMember, listFamilyMembers, reorderFamilyMembers, updateFamilyMember } from '@/lib/family-members';
import { addFamilyNote, deleteFamilyNote, setNotePinned, updateFamilyNote } from '@/lib/family-notes';
import { createFamilyTask, deleteFamilyTask, setTaskDone, updateFamilyTask } from '@/lib/family-tasks';
import { parseTaskInput } from '@/lib/family-tasks-logic';
import { createKioskDevice, renameKioskDevice, revokeKioskDevice } from '@/lib/kiosk-auth';
import { updateKioskControlSettings } from '@/lib/kiosk-control';
import type { KioskControlPatch } from '@/lib/kiosk/control-logic';
import { isDayString, madridDate } from '@/lib/madrid-time';

export interface ActionState {
  ok?: boolean;
  /** Código bajo `family.errors`. */
  error?: string;
  /** Guardado, pero con un aviso (p. ej. el calendario no se pudo descargar). */
  warning?: string;
  /** Sólo al crear una pantalla: la dirección con el secreto, una única vez. */
  kioskUrl?: string;
}

const PATH = '/dashboard/family';

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === 'string' ? value : '';
};

const done = (extra: ActionState = {}): ActionState => {
  revalidatePath(PATH);
  return { ok: true, ...extra };
};

async function member(run: (access: FamilyAccess) => Promise<ActionState>): Promise<ActionState> {
  const access = await getFamilyAccess();
  return access ? run(access) : { error: 'forbidden' };
}

async function manager(run: (access: FamilyAccess) => Promise<ActionState>): Promise<ActionState> {
  const access = await getFamilyManageAccess();
  return access ? run(access) : { error: 'forbidden' };
}

/* ---------- agenda ---------- */

export async function saveEvent(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId, actor }) => {
    const allDay = form.get('allDay') === 'on';
    const freq = text(form, 'freq') || 'none';
    const remind = text(form, 'remindMinutes');
    const parsed = parseEventInput({
      title: text(form, 'title'),
      category: text(form, 'category'),
      memberIds: form.getAll('memberIds').filter((v): v is string => typeof v === 'string'),
      allDay,
      startDate: text(form, 'startDate'),
      endDate: text(form, 'endDate'),
      startTime: allDay ? '' : text(form, 'startTime'),
      endTime: allDay ? '' : text(form, 'endTime'),
      location: text(form, 'location'),
      notes: text(form, 'notes'),
      repeat: {
        freq,
        weekdays: form.getAll('weekdays').map(Number),
        until: freq === 'none' ? '' : text(form, 'until'),
      },
      // Los de día completo no llevan recordatorio: los cubre el resumen de las 20:00.
      remindMinutes: allDay || !remind ? null : Number(remind),
    });
    if (!parsed.ok) return { error: parsed.error };
    const id = text(form, 'id');
    const result = id
      ? await updateFamilyEvent(householdId, id, parsed.value)
      : await createFamilyEvent(householdId, actor, parsed.value);
    return result.ok ? done() : { error: result.error };
  });
}

export async function removeEvent(eventId: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await deleteFamilyEvent(householdId, eventId)) ? done() : { error: 'not_found' },
  );
}

export async function cancelOccurrence(eventId: string, day: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await cancelEventOccurrence(householdId, eventId, day)) ? done() : { error: 'not_found' },
  );
}

/* ---------- tareas ---------- */

export async function saveTask(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId, actor }) => {
    const parsed = parseTaskInput({
      title: text(form, 'title'),
      emoji: text(form, 'emoji'),
      memberId: text(form, 'memberId'),
      schedule: text(form, 'schedule'),
      weekdays: form.getAll('weekdays').map(Number),
      dueDate: text(form, 'dueDate'),
    });
    if (!parsed.ok) return { error: parsed.error };
    const id = text(form, 'id');
    const result = id
      ? await updateFamilyTask(householdId, id, parsed.value)
      : await createFamilyTask(householdId, actor, parsed.value);
    return result.ok ? done() : { error: result.error };
  });
}

export async function removeTask(taskId: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await deleteFamilyTask(householdId, taskId)) ? done() : { error: 'not_found' },
  );
}

export async function toggleTask(taskId: string, checked: boolean): Promise<ActionState> {
  return member(async ({ householdId, actor }) =>
    (await setTaskDone(householdId, actor, taskId, madridDate(), checked)) ? done() : { error: 'not_found' },
  );
}

/* ---------- retos de los niños ---------- */

export async function saveChallenge(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId, actor }) => {
    const parsed = parseChallengeInput({
      title: text(form, 'title'),
      emoji: text(form, 'emoji'),
      memberId: text(form, 'memberId'),
      weekdays: form.getAll('weekdays').map(Number),
    });
    if (!parsed.ok) return { error: parsed.error };
    const id = text(form, 'id');
    const result = id
      ? await updateChallenge(householdId, id, parsed.value)
      : await createChallenge(householdId, actor, parsed.value);
    return result.ok ? done() : { error: result.error };
  });
}

export async function removeChallenge(challengeId: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await deleteChallenge(householdId, challengeId)) ? done() : { error: 'not_found' },
  );
}

/** `level: null` quita la carita. */
export async function markChallenge(challengeId: string, day: string, level: string | null): Promise<ActionState> {
  return member(async ({ householdId, actor }) => {
    if (!isDayString(day) || !(level === null || isFace(level))) return { error: 'invalid' };
    const result = await setChallengeMark(householdId, actor, challengeId, day, level, madridDate());
    return result === 'ok' ? done() : { error: result };
  });
}

export async function saveReward(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId }) => {
    const parsed = parseRewardInput({ goal: text(form, 'goal'), prize: text(form, 'prize') });
    if (!parsed.ok) return { error: parsed.error };
    return (await setReward(householdId, text(form, 'memberId'), parsed.value))
      ? done()
      : { error: 'invalid_member' };
  });
}

/* ---------- notas ---------- */

export async function saveNote(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId, actor }) => {
    const id = text(form, 'id');
    const result = id
      ? await updateFamilyNote(householdId, id, text(form, 'body'), text(form, 'color'))
      : await addFamilyNote(householdId, actor, text(form, 'body'), text(form, 'color'));
    return result.ok ? done() : { error: result.error };
  });
}

export async function removeNote(noteId: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await deleteFamilyNote(householdId, noteId)) ? done() : { error: 'not_found' },
  );
}

export async function pinNote(noteId: string, pinned: boolean): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await setNotePinned(householdId, noteId, pinned)) ? done() : { error: 'not_found' },
  );
}

/* ---------- personas (cualquier miembro) ---------- */

export async function saveMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  return member(async ({ householdId }) => {
    const raw = {
      name: text(form, 'name'),
      kind: text(form, 'kind'),
      color: text(form, 'color'),
      emoji: text(form, 'emoji'),
      birthDate: text(form, 'birthDate'),
      userId: text(form, 'userId'),
    };
    const id = text(form, 'id');
    const result = id
      ? await updateFamilyMember(householdId, id, raw)
      : await createFamilyMember(householdId, raw);
    return result.ok ? done() : { error: result.error };
  });
}

export async function removeMember(memberId: string): Promise<ActionState> {
  return member(async ({ householdId }) =>
    (await deleteFamilyMember(householdId, memberId)) ? done() : { error: 'not_found' },
  );
}

export async function moveMember(memberId: string, step: -1 | 1): Promise<ActionState> {
  return member(async ({ householdId }) => {
    const ids = (await listFamilyMembers(householdId)).map((m) => m.id);
    const from = ids.indexOf(memberId);
    const to = from + (step === 1 ? 1 : -1);
    if (from < 0 || to < 0 || to >= ids.length) return { error: 'not_found' };
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    await reorderFamilyMembers(householdId, ids);
    return done();
  });
}

/* ---------- calendarios y equipos (propietario o admin) ---------- */

export async function saveCalendar(_prev: ActionState, form: FormData): Promise<ActionState> {
  return manager(async ({ householdId }) => {
    const raw = {
      kind: text(form, 'kind') || 'calendar',
      preset: text(form, 'preset'),
      name: text(form, 'name'),
      url: text(form, 'url'),
      color: text(form, 'color'),
      memberId: text(form, 'memberId'),
    };
    const id = text(form, 'id');
    const result = id
      ? await updateFamilyCalendar(householdId, id, raw, form.get('enabled') === 'on')
      : await createFamilyCalendar(householdId, raw);
    if (!result.ok) return { error: result.error };
    return done(result.fetchError ? { warning: result.fetchError } : {});
  });
}

export async function removeCalendar(calendarId: string): Promise<ActionState> {
  return manager(async ({ householdId }) =>
    (await deleteFamilyCalendar(householdId, calendarId)) ? done() : { error: 'not_found' },
  );
}

/* ---------- pantallas de kiosco (propietario o admin) ---------- */

/** En producción manda `APP_URL`; en desarrollo, el host por el que se ha entrado (p. ej. la IP de la LAN). */
async function publicBaseUrl(): Promise<string> {
  if (process.env.NODE_ENV === 'production') return env.APP_URL.replace(/\/+$/, '');
  const host = (await headers()).get('host');
  return host ? `http://${host}` : env.APP_URL.replace(/\/+$/, '');
}

export async function addKiosk(_prev: ActionState, form: FormData): Promise<ActionState> {
  return manager(async ({ householdId, userId }) => {
    const result = await createKioskDevice(householdId, userId, {
      name: text(form, 'name'),
      locale: text(form, 'locale') || undefined,
    });
    if (!result.ok) return { error: result.error };
    return done({ kioskUrl: `${await publicBaseUrl()}/kiosk/${result.token}` });
  });
}

export async function renameKiosk(_prev: ActionState, form: FormData): Promise<ActionState> {
  return manager(async ({ householdId }) => {
    const result = await renameKioskDevice(householdId, text(form, 'id'), {
      name: text(form, 'name'),
      locale: text(form, 'locale') || undefined,
    });
    return result.ok ? done() : { error: result.error };
  });
}

export async function revokeKiosk(deviceId: string): Promise<ActionState> {
  return manager(async ({ householdId }) =>
    (await revokeKioskDevice(householdId, deviceId)) ? done() : { error: 'not_found' },
  );
}

/** Ajustes remotos del iPad. El cambio se valida en el servidor, venga de donde venga. */
export async function updateKioskControl(deviceId: string, patch: KioskControlPatch): Promise<ActionState> {
  return manager(async ({ householdId, userId }) => {
    const result = await updateKioskControlSettings(householdId, userId, deviceId, patch);
    return result.ok ? done() : { error: result.error };
  });
}
