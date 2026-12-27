import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, kioskDeviceControl, kioskDevices } from '@pradomotica/db';
import {
  applyPatch,
  controlPatchSchema,
  DEFAULT_CONTROL,
  effectiveControl,
  endScreenAway,
  isOnline,
  shouldPersist,
  startScreenAway,
  stepBrightness,
  statusSchema,
  type KioskControl,
  type KioskStatus,
} from './kiosk/control-logic';

interface Seen {
  status: KioskStatus;
  at: number;
}

/**
 * El último informe vive en memoria: el iPad llama cada 10 s y escribir cada vez
 * gastaría la microSD. Va en `globalThis` porque la ruta del kiosco y las páginas
 * pueden cargar copias distintas de este módulo en el mismo proceso.
 */
const memory = globalThis as typeof globalThis & {
  __kioskSeen?: Map<string, { latest: Seen; saved?: Seen }>;
};
const seen = (memory.__kioskSeen ??= new Map());

/** Los ajustes guardados, completados con los valores por defecto. */
const toControl = (settings: unknown): KioskControl => ({
  ...DEFAULT_CONTROL,
  ...(settings && typeof settings === 'object' ? (settings as Partial<KioskControl>) : {}),
});

export async function readKioskControl(deviceId: string, now = new Date()): Promise<KioskControl> {
  const [row] = await getDb()
    .select({ settings: kioskDeviceControl.settings })
    .from(kioskDeviceControl)
    .where(eq(kioskDeviceControl.deviceId, deviceId))
    .limit(1);
  return effectiveControl(toControl(row?.settings), now);
}

export async function reportKioskStatus(deviceId: string, status: KioskStatus): Promise<void> {
  const now = Date.now();
  const latest: Seen = { status, at: now };
  const saved = seen.get(deviceId)?.saved;
  if (!shouldPersist(saved, status, now)) {
    seen.set(deviceId, { latest, saved });
    return;
  }
  seen.set(deviceId, { latest, saved: latest });
  const statusAt = new Date(now);
  await getDb()
    .insert(kioskDeviceControl)
    .values({ deviceId, status, statusAt })
    .onConflictDoUpdate({ target: kioskDeviceControl.deviceId, set: { status, statusAt } });
}

/** Guarda ajustes que no ha decidido un usuario en ese panel: la propia pantalla o el modo «Fuera de casa». */
async function saveFromScreen(deviceId: string, settings: KioskControl, now: Date): Promise<void> {
  const values = { settings, updatedByUserId: null, updatedAt: now };
  await getDb()
    .insert(kioskDeviceControl)
    .values({ deviceId, ...values })
    .onConflictDoUpdate({ target: kioskDeviceControl.deviceId, set: values });
}

export async function setAwayFromScreen(deviceId: string, now = new Date()): Promise<void> {
  await saveFromScreen(deviceId, startScreenAway(await readKioskControl(deviceId, now), now), now);
}

export async function endAwayFromScreen(deviceId: string, seq: number, now = new Date()): Promise<void> {
  const next = endScreenAway(await readKioskControl(deviceId, now), seq);
  if (next) await saveFromScreen(deviceId, next, now);
}

/** Sube o baja el brillo que toca ahora (el de día o el de noche) y lo devuelve. */
export async function stepBrightnessFromScreen(
  deviceId: string,
  direction: 'up' | 'down',
  night: boolean,
  now = new Date(),
): Promise<number> {
  const current = await readKioskControl(deviceId, now);
  const key = night ? 'nightBrightness' : 'dayBrightness';
  const value = stepBrightness(current[key], direction, night);
  await saveFromScreen(deviceId, { ...current, [key]: value }, now);
  return value;
}

export async function updateKioskControlSettings(
  householdId: string,
  userId: string,
  deviceId: string,
  raw: unknown,
): Promise<{ ok: true } | { ok: false; error: 'invalid' | 'not_found' }> {
  const patch = controlPatchSchema.safeParse(raw);
  if (!patch.success) return { ok: false, error: 'invalid' };
  // El hogar sale de la sesión: un id de pantalla ajeno no debe poder tocarse.
  const [device] = await getDb()
    .select({ id: kioskDevices.id })
    .from(kioskDevices)
    .where(
      and(eq(kioskDevices.id, deviceId), eq(kioskDevices.householdId, householdId), isNull(kioskDevices.revokedAt)),
    )
    .limit(1);
  if (!device) return { ok: false, error: 'not_found' };

  const now = new Date();
  const settings = applyPatch(await readKioskControl(deviceId, now), patch.data, now);
  const values = { settings, updatedByUserId: userId, updatedAt: now };
  await getDb()
    .insert(kioskDeviceControl)
    .values({ deviceId, ...values })
    .onConflictDoUpdate({ target: kioskDeviceControl.deviceId, set: values });
  return { ok: true };
}

/**
 * Apaga las pantallas del hogar por el modo «Fuera de casa» y devuelve las que ha
 * cambiado. Una con «Me voy» puesto en ella también cuenta: si no, un toque la
 * encendería. Las que ya estaban fuera desde Avyra se dejan como están.
 */
export async function holdKiosksAway(householdId: string, now = new Date()): Promise<string[]> {
  const screens = await getDb()
    .select({ id: kioskDevices.id })
    .from(kioskDevices)
    .where(and(eq(kioskDevices.householdId, householdId), isNull(kioskDevices.revokedAt)));
  const changed: string[] = [];
  for (const { id } of screens) {
    const control = await readKioskControl(id, now);
    if (control.away && !control.awayByScreen) continue;
    await saveFromScreen(id, applyPatch(control, { away: true }, now), now);
    changed.push(id);
  }
  return changed;
}

/** Devuelve las pantallas a su horario, salvo las que alguien haya cambiado desde entonces. */
export async function releaseKiosksAway(deviceIds: string[], now = new Date()): Promise<void> {
  if (deviceIds.length === 0) return;
  const screens = await getDb()
    .select({ id: kioskDevices.id })
    .from(kioskDevices)
    .where(and(inArray(kioskDevices.id, deviceIds), isNull(kioskDevices.revokedAt)));
  for (const { id } of screens) {
    const control = await readKioskControl(id, now);
    if (control.away && !control.awayByScreen) {
      await saveFromScreen(id, applyPatch(control, { away: false }, now), now);
    }
  }
}

export interface KioskControlView {
  control: KioskControl;
  status: KioskStatus | null;
  statusAt: Date | null;
  online: boolean;
}

export async function listKioskControls(deviceIds: string[]): Promise<Record<string, KioskControlView>> {
  if (deviceIds.length === 0) return {};
  const rows = await getDb()
    .select()
    .from(kioskDeviceControl)
    .where(inArray(kioskDeviceControl.deviceId, deviceIds));
  const now = new Date();
  return Object.fromEntries(
    deviceIds.map((id) => {
      const row = rows.find((r) => r.deviceId === id);
      const live = seen.get(id)?.latest;
      // Tras un reinicio del servidor no hay memoria: vale lo último guardado.
      const stored = statusSchema.safeParse(row?.status);
      const status = live?.status ?? (stored.success ? stored.data : null);
      const statusAt = live ? new Date(live.at) : (row?.statusAt ?? null);
      return [
        id,
        {
          control: effectiveControl(toControl(row?.settings), now),
          status,
          statusAt,
          online: isOnline(live?.at, now.getTime()),
        },
      ];
    }),
  );
}
