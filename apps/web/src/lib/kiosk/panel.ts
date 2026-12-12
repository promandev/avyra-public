/** Un panel del kiosco carga por su cuenta: si falla o tarda, sólo cae él. */
export type Panel<T> = { ok: true; value: T } | { ok: false };

export async function settle<T>(work: () => Promise<T>, ms: number | null, label: string): Promise<Panel<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const task = work();
    const value =
      ms == null
        ? await task
        : await Promise.race([
            task,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms);
            }),
          ]);
    return { ok: true, value };
  } catch (err) {
    // Sin URL ni secreto en el log: sólo el panel y el motivo.
    console.error(`[kiosk] panel ${label} failed:`, err instanceof Error ? err.message : err);
    return { ok: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
