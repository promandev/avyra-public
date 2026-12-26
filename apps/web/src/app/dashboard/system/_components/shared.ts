import { useEffect, useRef } from 'react';

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const data = (await res.json().catch(() => ({}))) as { error?: unknown };
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
  return data as T;
}

export const postJson = <T,>(url: string, body: unknown) =>
  request<T>(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Sondeo que no se solapa consigo mismo y descansa con la pestaña oculta. */
export function usePoll(load: () => Promise<void>, everyMs: number, enabled: boolean) {
  const inflight = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const tick = async () => {
      if (inflight.current || document.hidden) return;
      inflight.current = true;
      try {
        await load();
      } finally {
        inflight.current = false;
      }
    };
    void tick();
    const id = setInterval(tick, everyMs);
    return () => clearInterval(id);
  }, [load, everyMs, enabled]);
}
