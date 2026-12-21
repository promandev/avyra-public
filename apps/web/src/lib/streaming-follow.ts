import type { FollowSessionRow } from '@pradomotica/db';

/**
 * A quién de la lista de seguidos hay que ver ahora mismo.
 *
 * Cada emisión sortea una sola vez cuándo se entra (entre la primera y la
 * segunda hora) y cuándo se sale (entre la cuarta y la quinta). El sorteo se
 * guarda: si se repitiese en cada comprobación, la hora dependería de la
 * frecuencia del temporizador y un reinicio la movería a mitad de emisión.
 */

export const JOIN_WINDOW_MIN = [60, 120] as const;
export const LEAVE_WINDOW_MIN = [240, 300] as const;
/** Comprobaciones seguidas sin minar antes de ponerse a seguir. */
export const IDLE_TICKS = 2;
export const MAX_FOLLOWED = 10;

export type Sessions = Record<string, FollowSessionRow>;

export type Lookup =
  | {
      status: 'live';
      streamId: string;
      channelId: number;
      startedAt: Date;
      gameName: string | null;
      gameId: string | null;
    }
  | { status: 'offline' }
  /** Twitch no ha contestado: no es lo mismo que estar apagado. */
  | { status: 'unknown' };

export interface Marks {
  joinAfterMin: number;
  leaveAfterMin: number;
}

export type Phase = 'offline' | 'waiting' | 'window' | 'past';

export interface Pick {
  login: string;
  manual: boolean;
}

/** La lista guardada o, si nunca se ha tocado, el canal único de antes. */
export function followList(stored: string[] | null, previous: string | null): string[] {
  return stored ?? (previous ? [previous.toLowerCase()] : []);
}

export function addChannel(list: string[], login: string): string[] {
  return list.includes(login) ? list : [...list, login];
}

export function removeChannel(list: string[], login: string): string[] {
  return list.filter((l) => l !== login);
}

export function moveChannel(list: string[], login: string, step: -1 | 1): string[] {
  const from = list.indexOf(login);
  const to = from + step;
  const other = list[to];
  if (from < 0 || other === undefined) return list;
  const next = [...list];
  next[from] = other;
  next[to] = login;
  return next;
}

export function nextIdleTicks(previous: number, mining: boolean): number {
  return mining ? 0 : Math.min(IDLE_TICKS, previous + 1);
}

/** Aplica lo que ha dicho Twitch, sorteando sólo las emisiones nuevas. */
export function updateSessions(
  order: string[],
  previous: Sessions,
  lookups: Record<string, Lookup>,
  draw: () => Marks,
): Sessions {
  const next: Sessions = {};
  for (const login of order) {
    const known = previous[login];
    const lookup = lookups[login] ?? { status: 'unknown' };

    if (lookup.status === 'unknown') {
      if (known) next[login] = known;
    } else if (lookup.status === 'offline') {
      // Se conservan los tramos: si era un parpadeo de Twitch y vuelve la misma
      // emisión, no se sortean otra vez.
      next[login] = { ...known, live: false };
    } else {
      const same = known?.streamId === lookup.streamId;
      next[login] = {
        ...(same ? known : draw()),
        live: true,
        streamId: lookup.streamId,
        channelId: lookup.channelId,
        startedAt: lookup.startedAt.toISOString(),
        gameName: lookup.gameName,
        gameId: lookup.gameId,
      };
    }
  }
  return next;
}

export function elapsedMin(row: FollowSessionRow, now: Date): number {
  return row.startedAt ? Math.floor((now.getTime() - Date.parse(row.startedAt)) / 60_000) : 0;
}

export function phaseOf(row: FollowSessionRow | undefined, now: Date): Phase {
  if (!row?.live) return 'offline';
  const minutes = elapsedMin(row, now);
  if (minutes >= (row.leaveAfterMin ?? LEAVE_WINDOW_MIN[1])) return 'past';
  return minutes >= (row.joinAfterMin ?? JOIN_WINDOW_MIN[1]) ? 'window' : 'waiting';
}

/**
 * Lo encendido a mano manda mientras dure su emisión. Si no, y con el
 * automático armado y el minero parado, el primero de la lista que esté dentro
 * de su tramo.
 */
export function pickChannel({
  order,
  sessions,
  armed,
  idleTicks,
  now,
}: {
  order: string[];
  sessions: Sessions;
  armed: boolean;
  idleTicks: number;
  now: Date;
}): Pick | null {
  const forced = order.find((l) => sessions[l]?.live && sessions[l]?.manual === 'on');
  if (forced) return { login: forced, manual: true };

  if (!armed || idleTicks < IDLE_TICKS) return null;

  const login = order.find(
    (l) => sessions[l]?.manual !== 'off' && phaseOf(sessions[l], now) === 'window',
  );
  return login ? { login, manual: false } : null;
}

/** Ver o dejar de ver un canal a mano, hasta que acabe su emisión. */
export function setManual(sessions: Sessions, login: string, on: boolean): Sessions {
  const next: Sessions = {};
  for (const [key, row] of Object.entries(sessions)) {
    if (key === login) {
      next[key] = { ...row, manual: on ? 'on' : 'off' };
    } else if (on && row.manual === 'on') {
      // Sólo uno a la vez.
      const rest = { ...row };
      delete rest.manual;
      next[key] = rest;
    } else {
      next[key] = row;
    }
  }
  return next;
}
