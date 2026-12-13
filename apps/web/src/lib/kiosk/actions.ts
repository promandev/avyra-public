import 'server-only';

import { refreshHouseholdFeeds } from '../family-calendars';
import { setChallengeMark } from '../family-challenges';
import { createFamilyEvent, deleteKioskEvent } from '../family-events';
import { addFamilyNote, deleteFamilyNote } from '../family-notes';
import { createFamilyTask, deleteKioskTask, setTaskDone } from '../family-tasks';
import type { FamilyActor } from '../family-types';
import type { KioskPrincipal } from '../kiosk-auth';
import { setAwayFromScreen, stepBrightnessFromScreen } from '../kiosk-control';
import { madridDate } from '../madrid-time';
import { addShoppingItem, assertAlexaList, updateShoppingItem } from '../shopping';
import type { KioskAction } from './action-input';
import { getKioskList } from './data';
import { isNight } from './respond';

export type KioskActionResult =
  | { status: 200; brightness?: number }
  | { status: 400 | 403 | 404 | 409 | 502; error: string };

/** Sólo la primera lista, y además se comprueba que es de Alexa, como en la app. */
async function checkList(householdId: string, listId: string): Promise<boolean> {
  const list = await getKioskList(householdId);
  if (!list || list.id !== listId) return false;
  await assertAlexaList(listId);
  return true;
}

export async function runKioskAction(kiosk: KioskPrincipal, input: KioskAction): Promise<KioskActionResult> {
  const actor: FamilyActor = { kind: 'kiosk', deviceId: kiosk.deviceId, name: kiosk.name };
  const hh = kiosk.householdId;

  switch (input.action) {
    case 'challenge.mark': {
      const result = await setChallengeMark(hh, actor, input.id, input.day, input.level, madridDate());
      if (result === 'ok') return { status: 200 };
      // La página se quedó abierta de ayer: el día que pide ya no es hoy.
      return result === 'day_not_allowed' ? { status: 409, error: result } : { status: 404, error: result };
    }
    case 'calendar.refresh':
      await refreshHouseholdFeeds(hh);
      return { status: 200 };
    case 'screen.away':
      await setAwayFromScreen(kiosk.deviceId);
      return { status: 200 };
    case 'screen.brightness':
      return {
        status: 200,
        brightness: await stepBrightnessFromScreen(kiosk.deviceId, input.direction, isNight(new Date())),
      };
    case 'event.add': {
      const r = await createFamilyEvent(hh, actor, input.event);
      return r.ok ? { status: 200 } : { status: 400, error: r.error };
    }
    case 'event.delete':
      return (await deleteKioskEvent(hh, input.id)) ? { status: 200 } : { status: 404, error: 'not_found' };
    case 'task.add': {
      const r = await createFamilyTask(hh, actor, input.task);
      return r.ok ? { status: 200 } : { status: 400, error: r.error };
    }
    case 'task.delete':
      return (await deleteKioskTask(hh, input.id)) ? { status: 200 } : { status: 404, error: 'not_found' };
    case 'task.toggle':
      return (await setTaskDone(hh, actor, input.id, madridDate(), input.done))
        ? { status: 200 }
        : { status: 404, error: 'not_found' };
    case 'note.add': {
      const r = await addFamilyNote(hh, actor, input.body, input.color);
      return r.ok ? { status: 200 } : { status: 400, error: r.error };
    }
    case 'note.delete':
      return (await deleteFamilyNote(hh, input.id)) ? { status: 200 } : { status: 404, error: 'not_found' };
    case 'shopping.add':
    case 'shopping.toggle': {
      try {
        if (!(await checkList(hh, input.list))) return { status: 403, error: 'list_not_allowed' };
        if (input.action === 'shopping.add') await addShoppingItem(input.list, input.item);
        else await updateShoppingItem(input.list, input.uid, { completed: input.done });
        return { status: 200 };
      } catch (err) {
        console.error('[kiosk] shopping write failed:', err instanceof Error ? err.message : err);
        return { status: 502, error: 'unavailable' };
      }
    }
  }
}
