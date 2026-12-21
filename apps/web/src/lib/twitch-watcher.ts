import 'server-only';

/**
 * Cliente de `twitch-watcher`, el contenedor que ve los canales seguidos con la
 * sesión de Twitch del minero. La app sólo le dice a quién ver: la sesión no
 * sale de allí.
 */

const TIMEOUT_MS = 4000;

export interface WatcherTarget {
  login: string;
  channelId: number;
  streamId: string;
  gameName: string | null;
  gameId: string | null;
}

export interface WatcherStatus {
  /** Canal que está viendo, o `null`. */
  target: string | null;
  minutes: number;
  lastSegmentAt: string | null;
  /** Código del último fallo, p. ej. `no_session`. */
  error: string | null;
}

async function call(path: string, body?: unknown): Promise<WatcherStatus | null> {
  const base = process.env.TWITCH_WATCHER_URL?.trim().replace(/\/+$/, '');
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as WatcherStatus) : null;
  } catch {
    // Caído o sin desplegar: se enseña como tal, no rompe nada.
    return null;
  }
}

export const getWatcherStatus = () => call('/status');

/** Fija o renueva el canal. Sin renovar, el visor lo suelta a los tres minutos. */
export const setWatcherTarget = (target: WatcherTarget | null) => call('/target', { target });
