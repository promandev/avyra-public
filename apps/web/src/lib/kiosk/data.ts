import 'server-only';

import { eq } from 'drizzle-orm';
import { getDb, households } from '@pradomotica/db';
import { getAgenda } from '../family-agenda';
import { getUpcomingMatches } from '../family-calendars';
import { listFamilyMembers } from '../family-members';
import { listFamilyNotes } from '../family-notes';
import { getTasksForDay } from '../family-tasks';
import type { KioskPrincipal } from '../kiosk-auth';
import { addDays, madridDate } from '../madrid-time';
import { getShoppingItems, getShoppingLists, isHaConfigured } from '../shopping';
import { getListOrder } from '../shopping-prefs';
import { getWeatherForLocation, wmoToEmoji } from '../weather';
import { groupByDay } from '../family-agenda-merge';
import { settle } from './panel';
import type { HoyData, MemberView, ShoppingView, WeatherView, WeekData } from './render';

/** El peor caso de la página queda muy por debajo de los 15 s y del corte del túnel. */
const WEATHER_TIMEOUT_MS = 5_000;
const SHOPPING_TIMEOUT_MS = 8_000;

async function loadWeather(householdId: string): Promise<WeatherView | null> {
  const [row] = await getDb()
    .select({ address: households.address })
    .from(households)
    .where(eq(households.id, householdId))
    .limit(1);
  if (!row?.address) return null;
  const w = await getWeatherForLocation(row.address);
  // La librería devuelve null cuando Open-Meteo no responde: aquí es un panel caído.
  if (!w) throw new Error('weather unavailable');
  const today = w.daily[0];
  return {
    emoji: wmoToEmoji(w.current.weatherCode, w.current.isDay),
    temperature: Math.round(w.current.temperature),
    max: today?.tempMax ?? null,
    min: today?.tempMin ?? null,
  };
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
  return rows.map((m) => ({ id: m.id, name: m.name, color: m.color, emoji: m.emoji }));
}

export async function loadHoy(kiosk: KioskPrincipal, now = new Date()): Promise<HoyData> {
  const today = madridDate(now);
  const tomorrow = addDays(today, 1);
  const hh = kiosk.householdId;
  const members = await loadMembers(hh);

  const [weather, agenda, tasks, notes, shopping, matches] = await Promise.all([
    settle(() => loadWeather(hh), WEATHER_TIMEOUT_MS, 'weather'),
    settle(() => getAgenda(hh, today, tomorrow), null, 'agenda'),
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
    // Sin tope propio: cada feed espera como mucho 8 s en frío y luego no espera.
    settle(() => getUpcomingMatches(hh, now), null, 'matches'),
  ]);

  return { now, today, tomorrow, members, weather, agenda, tasks, notes, shopping, matches };
}

export async function loadWeek(kiosk: KioskPrincipal, now = new Date()): Promise<WeekData> {
  const today = madridDate(now);
  const last = addDays(today, 6);
  const hh = kiosk.householdId;
  const [members, weather, days] = await Promise.all([
    loadMembers(hh),
    settle(() => loadWeather(hh), WEATHER_TIMEOUT_MS, 'weather'),
    settle(
      async () => groupByDay(await getAgenda(hh, today, last, { matches: true }), { fromDay: today, toDay: last }),
      null,
      'week',
    ),
  ]);
  return { now, today, members, weather, days };
}
