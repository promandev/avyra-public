import 'server-only';

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { familyCalendars, familyMembers, getDb, type FamilyCalendar } from '@pradomotica/db';
import { z } from 'zod';
import { decrypt, encrypt } from './crypto';
import { createFeedCache, createThrottle } from './feed-cache';
import { buildAgenda, type ExternalOccurrence } from './family-agenda-merge';
import { MEMBER_COLORS, type AgendaEntry } from './family-types';
import { findTeamPreset, toMatchOccurrence, UPCOMING_DAYS, upcomingMatches } from './football';
import { addressesInFeedUrl, parseCalendar, type ParsedCalendar } from './ical-events';
import { fetchIcs, IcalFetchError, normalizeCalendarUrl, type IcalFetchErrorCode } from './ical-fetch';
import { newId } from './id';
import { addDays, madridDate } from './madrid-time';

export type CalendarKind = 'calendar' | 'football';

const TTL_MS: Record<CalendarKind, number> = { calendar: 15 * 60_000, football: 6 * 60 * 60_000 };
const COLD_WAIT_MS = 8_000;
/** Al guardar se espera a la descarga para avisar del error en el momento. */
const SAVE_WAIT_MS = 11_000;
/** La agenda de la app mira 60 días; los partidos, 30. */
const WINDOW_AHEAD_DAYS = 90;
/** Hacia atrás: el kiosco enseña la semana anterior entera, de lunes a domingo. */
const WINDOW_BEHIND_DAYS = 14;
const MANUAL_REFRESH_EVERY_MS = 60_000;

// En `globalThis` para que rutas, acciones y el temporizador compartan caché.
const holder = globalThis as unknown as {
  familyFeeds?: ReturnType<typeof createFeedCache<ParsedCalendar>>;
  familyFeedRefresh?: ReturnType<typeof createThrottle>;
};
const cache = (holder.familyFeeds ??= createFeedCache<ParsedCalendar>());
const mayRefresh = (holder.familyFeedRefresh ??= createThrottle(MANUAL_REFRESH_EVERY_MS));

async function saveStatus(id: string, error: IcalFetchErrorCode | null): Promise<void> {
  const db = getDb();
  if (!error) {
    await db
      .update(familyCalendars)
      .set({ lastSuccessAt: new Date(), lastError: null, lastErrorAt: null })
      .where(eq(familyCalendars.id, id));
    return;
  }
  // Sólo cuando cambia el estado: no una escritura por cada reintento.
  await db
    .update(familyCalendars)
    .set({ lastError: error, lastErrorAt: new Date() })
    .where(and(eq(familyCalendars.id, id), sql`${familyCalendars.lastError} IS DISTINCT FROM ${error}`));
}

const errorCode = (error: unknown): IcalFetchErrorCode =>
  error instanceof IcalFetchError ? error.code : 'not_calendar';

const feedKey = (row: FamilyCalendar) => `${row.id}:${row.urlEnc}`;

function feedOptions(row: FamilyCalendar, waitMs: number, onDone?: (error: IcalFetchErrorCode | null) => void) {
  return {
    ttlMs: TTL_MS[row.kind],
    coldWaitMs: waitMs,
    load: async () => {
      const url = decrypt(row.urlEnc);
      const text = await fetchIcs(url);
      const today = madridDate();
      return parseCalendar(text, addDays(today, -WINDOW_BEHIND_DAYS), addDays(today, WINDOW_AHEAD_DAYS), {
        selfAddresses: addressesInFeedUrl(url),
      });
    },
    onSettled: (error: unknown) => {
      const code = error === null ? null : errorCode(error);
      onDone?.(code);
      // Ni la URL ni el detalle del error van al log: sólo el código.
      void saveStatus(row.id, code).catch(() => console.error('[family] calendar status write failed'));
    },
  };
}

function readFeed(
  row: FamilyCalendar,
  waitMs = COLD_WAIT_MS,
  onDone?: (error: IcalFetchErrorCode | null) => void,
): Promise<ParsedCalendar | null> {
  return cache.get(feedKey(row), feedOptions(row, waitMs, onDone));
}

/**
 * Vuelve a descargar los calendarios del hogar sin esperar a que caduquen: lo
 * que se acaba de dictar a un asistente se ve en cuanto el proveedor lo publica.
 * Como mucho una vez por minuto.
 */
export async function refreshHouseholdFeeds(householdId: string): Promise<'refreshed' | 'throttled'> {
  if (!mayRefresh(householdId)) return 'throttled';
  const rows = await getDb()
    .select()
    .from(familyCalendars)
    .where(and(eq(familyCalendars.householdId, householdId), eq(familyCalendars.enabled, true)));
  await Promise.all(
    rows.map((row) => cache.reload(feedKey(row), feedOptions(row, COLD_WAIT_MS)).catch(() => null)),
  );
  return 'refreshed';
}

function toOccurrences(row: FamilyCalendar, feed: ParsedCalendar): ExternalOccurrence[] {
  if (row.kind === 'football') {
    return feed.occurrences.map((o) =>
      toMatchOccurrence(o, feed.calName, { id: row.id, color: row.color, memberId: row.memberId, name: row.name }),
    );
  }
  return feed.occurrences.map((o) => ({
    ...o,
    calendarId: row.id,
    kind: 'calendar' as const,
    color: row.color,
    memberId: row.memberId,
  }));
}

/**
 * Lo que traen los calendarios externos entre dos días. Un feed caído no tumba a
 * los demás: se queda con sus últimos datos o, si nunca los tuvo, sin nada.
 */
export async function getExternalOccurrences(
  householdId: string,
  fromDay: string,
  toDay: string,
  kinds: CalendarKind[],
): Promise<ExternalOccurrence[]> {
  const rows = await getDb()
    .select()
    .from(familyCalendars)
    .where(
      and(
        eq(familyCalendars.householdId, householdId),
        eq(familyCalendars.enabled, true),
        inArray(familyCalendars.kind, kinds),
      ),
    );
  const all = await Promise.all(
    rows.map(async (row) => {
      const feed = await readFeed(row).catch(() => null);
      return feed ? toOccurrences(row, feed) : [];
    }),
  );
  return all.flat().filter((o) => o.endDay >= fromDay && o.day <= toDay);
}

/** Partidos de los equipos seguidos en los próximos 30 días, incluido el que se juega. */
export async function getUpcomingMatches(householdId: string, now = new Date()): Promise<AgendaEntry[]> {
  const fromDay = madridDate(now);
  const toDay = addDays(fromDay, UPCOMING_DAYS);
  const found = await getExternalOccurrences(householdId, fromDay, toDay, ['football']);
  return buildAgenda({ members: [], events: [], external: upcomingMatches(found, now), fromDay, toDay });
}

/* ---------- alta, cambio y baja (quien llama comprueba que es owner o admin) ---------- */

export type CalendarError =
  | 'name_required'
  | 'name_too_long'
  | 'invalid_url'
  | 'blocked_address'
  | 'invalid_color'
  | 'invalid_member'
  | 'unknown_preset'
  | 'already_followed'
  | 'not_found'
  | 'invalid';

/** Lo que puede volver al cliente: nunca la URL, sólo su host. */
export interface FamilyCalendarView {
  id: string;
  kind: CalendarKind;
  name: string;
  urlHost: string;
  color: string;
  memberId: string | null;
  preset: string | null;
  enabled: boolean;
  lastSuccessAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
}

const toView = (c: FamilyCalendar): FamilyCalendarView => ({
  id: c.id,
  kind: c.kind,
  name: c.name,
  urlHost: c.urlHost,
  color: c.color,
  memberId: c.memberId,
  preset: c.preset,
  enabled: c.enabled,
  lastSuccessAt: c.lastSuccessAt,
  lastError: c.lastError,
  lastErrorAt: c.lastErrorAt,
});

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const inputSchema = z.object({
  kind: z.enum(['calendar', 'football']).default('calendar'),
  preset: z.preprocess(emptyToUndefined, z.string().max(60).optional()),
  name: z.preprocess(emptyToUndefined, z.string().trim().max(40, 'name_too_long').optional()),
  url: z.preprocess(emptyToUndefined, z.string().max(2000, 'invalid_url').optional()),
  color: z.preprocess(emptyToUndefined, z.string().regex(/^#[0-9a-fA-F]{6}$/, 'invalid_color').optional()),
  memberId: z.preprocess((v) => emptyToUndefined(v) ?? null, z.string().max(64).nullable()),
});

type Parsed = z.infer<typeof inputSchema>;

function parseInput(raw: unknown): { ok: true; value: Parsed } | { ok: false; error: CalendarError } {
  const parsed = inputSchema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  const known: CalendarError[] = ['name_too_long', 'invalid_url', 'invalid_color'];
  const found = parsed.error.issues.map((i) => i.message).find((m) => known.includes(m as CalendarError));
  return { ok: false, error: (found as CalendarError | undefined) ?? 'invalid' };
}

async function memberInHousehold(householdId: string, memberId: string | null): Promise<boolean> {
  if (!memberId) return true;
  const [row] = await getDb()
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.id, memberId), eq(familyMembers.householdId, householdId)))
    .limit(1);
  return Boolean(row);
}

function protectUrl(raw: string): { urlEnc: string; urlHost: string } | CalendarError {
  try {
    const url = normalizeCalendarUrl(raw);
    return { urlEnc: encrypt(url.href), urlHost: url.hostname };
  } catch (error) {
    return error instanceof IcalFetchError && error.code === 'blocked_address' ? 'blocked_address' : 'invalid_url';
  }
}

/** Primera descarga nada más guardar, para decir en el momento si la URL no sirve. */
async function firstFetch(row: FamilyCalendar): Promise<IcalFetchErrorCode | null> {
  let result: IcalFetchErrorCode | null = null;
  await readFeed(row, SAVE_WAIT_MS, (code) => {
    result = code;
  }).catch(() => null);
  return result;
}

export async function listFamilyCalendars(householdId: string): Promise<FamilyCalendarView[]> {
  const rows = await getDb()
    .select()
    .from(familyCalendars)
    .where(eq(familyCalendars.householdId, householdId))
    .orderBy(asc(familyCalendars.createdAt));
  return rows.map(toView);
}

export type CalendarWriteResult =
  | { ok: true; id: string; fetchError: IcalFetchErrorCode | null }
  | { ok: false; error: CalendarError };

export async function createFamilyCalendar(householdId: string, raw: unknown): Promise<CalendarWriteResult> {
  const input = parseInput(raw);
  if (!input.ok) return input;
  const value = input.value;

  const preset = value.preset ? findTeamPreset(value.preset) : undefined;
  if (value.preset && !preset) return { ok: false, error: 'unknown_preset' };
  const name = value.name ?? preset?.name;
  if (!name) return { ok: false, error: 'name_required' };
  const url = preset?.url ?? value.url;
  if (!url) return { ok: false, error: 'invalid_url' };
  const secret = protectUrl(url);
  if (typeof secret === 'string') return { ok: false, error: secret };
  if (!(await memberInHousehold(householdId, value.memberId))) return { ok: false, error: 'invalid_member' };

  if (preset) {
    const [existing] = await getDb()
      .select({ id: familyCalendars.id })
      .from(familyCalendars)
      .where(and(eq(familyCalendars.householdId, householdId), eq(familyCalendars.preset, preset.id)))
      .limit(1);
    if (existing) return { ok: false, error: 'already_followed' };
  }

  const [row] = await getDb()
    .insert(familyCalendars)
    .values({
      id: newId(),
      householdId,
      kind: preset ? 'football' : value.kind,
      name,
      color: value.color ?? preset?.color ?? MEMBER_COLORS[5],
      memberId: value.memberId,
      preset: preset?.id ?? null,
      ...secret,
    })
    .returning();
  return { ok: true, id: row!.id, fetchError: await firstFetch(row!) };
}

/** La URL es opcional al editar: como no se enseña, vacía significa «la de antes». */
export async function updateFamilyCalendar(
  householdId: string,
  calendarId: string,
  raw: unknown,
  enabled: boolean,
): Promise<CalendarWriteResult> {
  const input = parseInput(raw);
  if (!input.ok) return input;
  const value = input.value;
  if (!value.name) return { ok: false, error: 'name_required' };
  if (!(await memberInHousehold(householdId, value.memberId))) return { ok: false, error: 'invalid_member' };

  const scope = and(eq(familyCalendars.id, calendarId), eq(familyCalendars.householdId, householdId));
  const [current] = await getDb().select().from(familyCalendars).where(scope).limit(1);
  if (!current) return { ok: false, error: 'not_found' };

  let secret: { urlEnc: string; urlHost: string } | undefined;
  // La URL de un equipo predefinido no se cambia: para eso está borrarlo.
  if (value.url && !current.preset) {
    const result = protectUrl(value.url);
    if (typeof result === 'string') return { ok: false, error: result };
    secret = result;
  }

  const [row] = await getDb()
    .update(familyCalendars)
    .set({
      name: value.name,
      color: value.color ?? current.color,
      memberId: value.memberId,
      enabled,
      ...secret,
      updatedAt: new Date(),
    })
    .where(scope)
    .returning();
  if (!row) return { ok: false, error: 'not_found' };
  if (secret) cache.forget(`${row.id}:`);
  return { ok: true, id: row.id, fetchError: secret && enabled ? await firstFetch(row) : null };
}

export async function deleteFamilyCalendar(householdId: string, calendarId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(familyCalendars)
    .where(and(eq(familyCalendars.id, calendarId), eq(familyCalendars.householdId, householdId)))
    .returning({ id: familyCalendars.id });
  if (rows.length === 0) return false;
  cache.forget(`${calendarId}:`);
  return true;
}
