import 'server-only';

import { eq } from 'drizzle-orm';
import { getDb, households } from '@pradomotica/db';
import { getAgenda } from '../family-agenda';
import { groupByDay } from '../family-agenda-merge';
import { getUpcomingMatches } from '../family-calendars';
import { getChallengeWeek } from '../family-challenges';
import { childBoards, weekStart } from '../family-challenges-logic';
import { listFamilyMembers } from '../family-members';
import { listFamilyNotes } from '../family-notes';
import { getTasksForDay } from '../family-tasks';
import type { AgendaEntry } from '../family-types';
import type { KioskPrincipal } from '../kiosk-auth';
import { readKioskControl } from '../kiosk-control';
import { addDays, madridDate } from '../madrid-time';
import { getShoppingItems, getShoppingLists, isHaConfigured } from '../shopping';
import { getListOrder } from '../shopping-prefs';
import { getWeatherForLocation } from '../weather';
import { loadIndoor } from './indoor';
import { settle } from './panel';
import type { Section } from './sections';
import type { CalendarView, KioskData, MemberView, ShoppingView, WeatherView } from './view';
import { toWeatherView } from './weather-logic';

/** El peor caso de la página queda muy por debajo de los 15 s y del corte del túnel. */
const WEATHER_TIMEOUT_MS = 5_000;
const HOME_TIMEOUT_MS = 5_000;
const SHOPPING_TIMEOUT_MS = 8_000;

async function loadWeather(householdId: string): Promise<WeatherView | null> {
  const [row] = await getDb()
    .select({ address: households.address })
    .from(households)
    .where(eq(households.id, householdId))
    .limit(1);
  if (!row?.address) return null;
  const weather = await getWeatherForLocation(row.address);
  // La librería devuelve null cuando Open-Meteo no responde: aquí es un panel caído.
  if (!weather) throw new Error('weather unavailable');
  return toWeatherView(weather);
}

/** La primera lista de Alexa según el orden guardado: la única que ve y toca el kiosco. */
export async function getKioskList(householdId: string) {
  if (!isHaConfigured()) throw new Error('home assistant not configured');
  const lists = await getShoppingLists(await getListOrder(householdId));
  return lists[0] ?? null;
}

async function loadShopping(householdId: string): Promise<ShoppingView | null> {
  const list = await getKioskList(householdId);
  if (!list) return null;
  const items = await getShoppingItems(list.id);
  return {
    listId: list.id,
    listName: list.name,
    items: items.map((i) => ({ uid: i.uid, summary: i.summary, done: i.status === 'completed' })),
  };
}

async function loadMembers(householdId: string): Promise<MemberView[]> {
  const rows = await listFamilyMembers(householdId);
  return rows.map((m) => ({ id: m.id, name: m.name, color: m.color, emoji: m.emoji, kind: m.kind }));
}

/** El primero de cada equipo seguido (ya vienen por orden de comienzo). */
function nextPerTeam(matches: AgendaEntry[]): AgendaEntry[] {
  const first = new Map<string, AgendaEntry>();
  for (const match of matches) if (!first.has(match.sourceId)) first.set(match.sourceId, match);
  return [...first.values()];
}

async function loadCalendar(householdId: string, today: string, week: number, now: Date): Promise<CalendarView> {
  const monday = addDays(weekStart(today), week * 7);
  const sunday = addDays(monday, 6);
  const [entries, matches] = await Promise.all([
    getAgenda(householdId, monday, sunday, { matches: true }),
    getUpcomingMatches(householdId, now),
  ]);
  return {
    week,
    days: groupByDay(entries, { fromDay: monday, toDay: sunday }),
    nextMatches: nextPerTeam(matches),
  };
}

export async function loadKiosk(
  kiosk: KioskPrincipal,
  view: { section: Section; saver: boolean; week: number },
  now = new Date(),
): Promise<KioskData> {
  const today = madridDate(now);
  const hh = kiosk.householdId;
  const members = await loadMembers(hh);

  const [weather, home, calendar, challenges, tasks, notes, shopping, control] = await Promise.all([
    settle(() => loadWeather(hh), WEATHER_TIMEOUT_MS, 'weather'),
    settle(() => loadIndoor(hh), HOME_TIMEOUT_MS, 'home'),
    // Sin tope propio: cada feed espera como mucho 8 s en frío y luego no espera.
    settle(() => loadCalendar(hh, today, view.week, now), null, 'calendar'),
    settle(
      async () => {
        const monday = weekStart(today);
        return childBoards(members, await getChallengeWeek(hh, monday), monday);
      },
      null,
      'challenges',
    ),
    settle(() => getTasksForDay(hh, today, members.map((m) => m.id)), null, 'tasks'),
    settle(
      async () =>
        (await listFamilyNotes(hh)).map((n) => ({
          id: n.id,
          body: n.body,
          color: n.color,
          pinned: n.pinned,
          authorName: n.authorName,
        })),
      null,
      'notes',
    ),
    settle(() => loadShopping(hh), SHOPPING_TIMEOUT_MS, 'shopping'),
    settle(() => readKioskControl(kiosk.deviceId, now), null, 'screen'),
  ]);

  return {
    now,
    today,
    section: view.section,
    saver: view.saver,
    members,
    weather,
    home,
    calendar,
    challenges,
    tasks,
    notes,
    shopping,
    screen: control.ok
      ? {
          away: control.value.away,
          override: control.value.screenOverride,
          offStart: control.value.offStart,
          offEnd: control.value.offEnd,
          dayBrightness: control.value.dayBrightness,
          nightBrightness: control.value.nightBrightness,
        }
      : null,
  };
}
