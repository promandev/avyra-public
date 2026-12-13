/**
 * Caché en memoria de feeds externos con «sirve lo viejo mientras refrescas»:
 * lo que haya se devuelve al instante y la descarga va por detrás, una sola a la
 * vez por clave. Si falla, se sigue enseñando lo último bueno. Sólo se espera
 * (con tope) la primera vez, tras un arranque.
 */

export interface FeedRead<T> {
  ttlMs: number;
  coldWaitMs: number;
  load: () => Promise<T>;
  /** Se llama tras cada descarga; `error` es `null` si fue bien. */
  onSettled?: (error: unknown) => void;
}

interface Entry<T> {
  data?: T;
  fetchedAt: number;
  failedAt: number;
  inflight?: Promise<void>;
}

/** Tras un fallo no se reintenta en cada lectura. */
const RETRY_AFTER_MS = 60_000;

export function createFeedCache<T>(now: () => number = Date.now) {
  const entries = new Map<string, Entry<T>>();

  function refresh(entry: Entry<T>, options: FeedRead<T>): Promise<void> {
    entry.inflight ??= options
      .load()
      .then(
        (data) => {
          entry.data = data;
          entry.fetchedAt = now();
          entry.failedAt = 0;
          options.onSettled?.(null);
        },
        (error: unknown) => {
          entry.failedAt = now();
          options.onSettled?.(error);
        },
      )
      .finally(() => {
        entry.inflight = undefined;
      });
    return entry.inflight;
  }

  return {
    async get(key: string, options: FeedRead<T>): Promise<T | null> {
      let entry = entries.get(key);
      if (!entry) {
        entry = { fetchedAt: 0, failedAt: 0 };
        entries.set(key, entry);
      }
      const stale = entry.data === undefined || now() - entry.fetchedAt >= options.ttlMs;
      const backingOff = entry.failedAt > 0 && now() - entry.failedAt < RETRY_AFTER_MS;
      if (!stale || backingOff) return entry.data ?? null;

      const pending = refresh(entry, options);
      if (entry.data !== undefined) return entry.data;

      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        pending,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, options.coldWaitMs);
        }),
      ]);
      clearTimeout(timer);
      return entry.data ?? null;
    },

    /**
     * Descarga ya, aunque lo guardado siga fresco o el último intento fallara.
     * Espera como mucho `coldWaitMs`; si falla o tarda, queda lo de antes.
     */
    async reload(key: string, options: FeedRead<T>): Promise<T | null> {
      let entry = entries.get(key);
      if (!entry) {
        entry = { fetchedAt: 0, failedAt: 0 };
        entries.set(key, entry);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        refresh(entry, options),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, options.coldWaitMs);
        }),
      ]);
      clearTimeout(timer);
      return entry.data ?? null;
    },

    /** Olvida las claves que empiecen así (calendario editado o borrado). */
    forget(prefix: string): void {
      for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
    },
  };
}

/** Deja pasar una vez cada `ms` por clave: el botón de actualizar no martillea al proveedor. */
export function createThrottle(ms: number, now: () => number = Date.now) {
  const last = new Map<string, number>();
  return (key: string): boolean => {
    const previous = last.get(key);
    if (previous !== undefined && now() - previous < ms) return false;
    last.set(key, now());
    return true;
  };
}
