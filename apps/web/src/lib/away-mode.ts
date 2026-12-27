import 'server-only';

import { cache } from 'react';
import { and, eq, ne } from 'drizzle-orm';

import {
  awayMode,
  cameras,
  devices,
  getDb,
  lights,
  thermostats,
  thermostatSchedules,
} from '@pradomotica/db';
import {
  awayEvents,
  convergeAway,
  emptyProgress,
  emptySnapshot,
  newAwayMemory,
  type AwayDeps,
  type AwayMemory,
  type AwayProgress,
  type AwaySnapshot,
  type AwayState,
} from './away-mode-engine';
import {
  awaySettingsSchema,
  defaultAwaySettings,
  type AwaySettings,
  type AwayView,
} from './away-mode-logic';
import { TABLET_CAMERA_MODEL } from './camera-access';
import { cameraHttpBase } from './camera-detection';
import { ensureCameraOn } from './camera-power';
import { decrypt } from './crypto';
import { logEvent } from './event-log';
import { suppressDeviceAlerts } from './device-alerts';
import { callHaService, getEntityState, getRawEntityState, listHaAutomations, listHaAutomationsTargeting } from './ha';
import { holdKiosksAway, releaseKiosksAway } from './kiosk-control';
import { sendPushToHousehold } from './push';
import { setClimatePower } from './thermostat-control';

/**
 * En `globalThis` porque el temporizador de `instrumentation.ts` y las acciones
 * pueden cargar copias distintas de este módulo en el mismo proceso, y dos
 * pasadas a la vez sobre el mismo hogar se pisarían la foto de vuelta.
 */
const shared = globalThis as typeof globalThis & {
  __awayMode?: { queue: Map<string, Promise<unknown>>; memory: Map<string, AwayMemory> };
};
const { queue, memory } = (shared.__awayMode ??= { queue: new Map(), memory: new Map() });

function exclusive<T>(householdId: string, work: () => Promise<T>): Promise<T> {
  const run = (queue.get(householdId) ?? Promise.resolve()).then(work, work);
  queue.set(householdId, run.catch(() => undefined));
  return run;
}

/** Una llamada a HA que no vuelve no puede dejar parada la pasada. */
const HA_TIMEOUT_MS = 20_000;
function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('HA timeout')), HA_TIMEOUT_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function householdLights(householdId: string) {
  return getDb()
    .select({ id: devices.id, name: devices.name, entityId: devices.haEntityId })
    .from(devices)
    .innerJoin(lights, eq(lights.deviceId, devices.id))
    .where(and(eq(devices.householdId, householdId), eq(devices.enabled, true)))
    .orderBy(devices.createdAt);
}

function buildDeps(householdId: string): AwayDeps {
  const db = getDb();
  return {
    now: Date.now,
    async save(state) {
      await db
        .update(awayMode)
        .set({ status: state.status, snapshot: state.snapshot, progress: state.progress, updatedAt: new Date() })
        .where(eq(awayMode.householdId, householdId));
    },
    async thermostats() {
      const rows = await db
        .select({ id: devices.id, name: devices.name, entityId: devices.haEntityId, scale: thermostats.temperatureScale })
        .from(devices)
        .innerJoin(thermostats, eq(thermostats.deviceId, devices.id))
        .where(and(eq(devices.householdId, householdId), eq(devices.enabled, true)));
      return rows.flatMap((r) => (r.entityId?.startsWith('climate.') ? [{ ...r, entityId: r.entityId }] : []));
    },
    schedules: (deviceId) =>
      db.select().from(thermostatSchedules).where(eq(thermostatSchedules.deviceId, deviceId)),
    automationsFor: (entityId) => bounded(listHaAutomationsTargeting(entityId)),
    automations: () => bounded(listHaAutomations()),
    setAutomation: (entityId, on) => bounded(callHaService('automation', on ? 'turn_on' : 'turn_off', entityId)),
    async climate(entityId) {
      const raw = await getRawEntityState(entityId);
      if (!raw) return null;
      const { temperature, hvac_modes: modes } = raw.attributes ?? {};
      return {
        state: raw.state,
        target: typeof temperature === 'number' ? temperature : null,
        modes: Array.isArray(modes) ? modes.filter((m): m is string => typeof m === 'string') : [],
      };
    },
    setClimateMode: (entityId, mode) =>
      bounded(
        mode === 'auto'
          ? callHaService('climate', 'set_hvac_mode', entityId, { hvac_mode: 'auto' })
          : setClimatePower(entityId, mode === 'heat'),
      ),
    setClimateTarget: (entityId, temperature) =>
      bounded(callHaService('climate', 'set_temperature', entityId, { temperature })),
    async lights(ids) {
      const rows = await householdLights(householdId);
      return rows.flatMap((r) => (r.entityId && ids.includes(r.id) ? [{ ...r, entityId: r.entityId }] : []));
    },
    lightState: getEntityState,
    setLight: (entityId, on) =>
      bounded(callHaService(entityId.split('.')[0] || 'light', on ? 'turn_on' : 'turn_off', entityId)),
    silence: suppressDeviceAlerts,
    holdHubs: () => holdKiosksAway(householdId),
    releaseHubs: releaseKiosksAway,
    async cameras() {
      const rows = await db
        .select({
          id: devices.id,
          name: devices.name,
          model: cameras.model,
          sd: cameras.sdHttpUrlEnc,
          snapshot: cameras.snapshotUrlEnc,
          rtsp: cameras.rtspUrlEnc,
        })
        .from(devices)
        .innerJoin(cameras, eq(cameras.deviceId, devices.id))
        .where(and(eq(devices.householdId, householdId), eq(devices.enabled, true)));
      return rows.flatMap((r) => {
        const url = r.sd ?? r.snapshot ?? r.rtsp;
        if (r.model === TABLET_CAMERA_MODEL || !url) return [];
        let base: string | null = null;
        try {
          base = cameraHttpBase(decrypt(url));
        } catch {
          // URL cifrada con otra clave: no hay a quién preguntar.
        }
        const address = base;
        return address ? [{ id: r.id, name: r.name, answers: () => ensureCameraOn(address) }] : [];
      });
    },
    // Sin id de aparato: silenciar los avisos de una cámara no debe callar éste.
    notifyCamera: (camera, alert) =>
      sendPushToHousehold(
        householdId,
        {
          title: alert === 'offline' ? '⚠️ Una cámara no responde' : '✅ La cámara vuelve a responder',
          body:
            alert === 'offline'
              ? `"${camera.name}" lleva al menos 15 minutos sin responder y estás fuera de casa.`
              : `"${camera.name}" vuelve a responder.`,
          url: '/dashboard/cameras',
          tag: `away-camera:${camera.id}`,
        },
        'cameras',
      ),
  };
}

type Row = typeof awayMode.$inferSelect;

async function readRow(householdId: string): Promise<Row | null> {
  const [row] = await getDb().select().from(awayMode).where(eq(awayMode.householdId, householdId)).limit(1);
  return row ?? null;
}

/** Los ajustes guardados o, si no hay o ya no valen, los iniciales con todas las luces. */
function readSettings(row: Row | null, lightIds: string[]): AwaySettings {
  const parsed = awaySettingsSchema.safeParse(row?.settings);
  return parsed.success ? parsed.data : defaultAwaySettings(lightIds);
}

const readProgress = (row: Row | null): AwayProgress => ({
  ...emptyProgress(),
  ...((row?.progress as Partial<AwayProgress> | null) ?? {}),
});

/** Sólo dentro de `exclusive`. */
async function converge(householdId: string): Promise<void> {
  const row = await readRow(householdId);
  if (!row || row.status === 'off') return;
  const state: AwayState = {
    status: row.status,
    settings: readSettings(row, []),
    snapshot: { ...emptySnapshot(), ...((row.snapshot as Partial<AwaySnapshot> | null) ?? {}) },
    progress: readProgress(row),
  };
  let mine = memory.get(householdId);
  if (!mine) memory.set(householdId, (mine = newAwayMemory()));
  const before = structuredClone(state);
  try {
    await convergeAway(state, buildDeps(householdId), mine);
  } finally {
    for (const { type, detail } of awayEvents(before, state)) {
      logEvent(`away.${type}`, { target: householdId, metadata: detail });
    }
  }
}

/** Pasada de cada minuto. Con el modo apagado sólo cuesta una consulta. */
export async function runAwayModeTick(): Promise<void> {
  const rows = await getDb()
    .select({ householdId: awayMode.householdId })
    .from(awayMode)
    .where(ne(awayMode.status, 'off'));
  for (const { householdId } of rows) {
    await exclusive(householdId, () => converge(householdId)).catch((err) =>
      console.error('[away] Pass failed:', err instanceof Error ? err.message : err),
    );
  }
}

/** El túnel corta a los ~100 s: si los aparatos tardan, se sigue por detrás. */
const ACTION_WAIT_MS = 40_000;

async function change(
  householdId: string,
  userId: string,
  event: 'on' | 'off' | 'settings',
  update: (row: Row | null) => Partial<typeof awayMode.$inferInsert>,
): Promise<void> {
  const work = exclusive(householdId, async () => {
    const values = { ...update(await readRow(householdId)), updatedByUserId: userId, updatedAt: new Date() };
    await getDb()
      .insert(awayMode)
      .values({ householdId, ...values })
      .onConflictDoUpdate({ target: awayMode.householdId, set: values });
    logEvent(`away.${event}`, {
      userId,
      target: householdId,
      metadata: values.settings ? { settings: values.settings } : undefined,
    });
    // Un cambio pedido a mano se intenta ya, sin esperas de fallos anteriores.
    memory.delete(householdId);
    await converge(householdId).catch((err) =>
      console.error('[away] Pass failed:', err instanceof Error ? err.message : err),
    );
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, ACTION_WAIT_MS)))]);
  clearTimeout(timer);
}

export async function startAway(householdId: string, userId: string, settings: AwaySettings): Promise<void> {
  await change(householdId, userId, 'on', (row) =>
    row?.status === 'on'
      ? { settings }
      : // La foto de una vuelta a medias se conserva: es la de verdad.
        { status: 'on', settings, activatedAt: new Date(), progress: emptyProgress() },
  );
}

export async function endAway(householdId: string, userId: string): Promise<void> {
  await change(householdId, userId, 'off', (row) =>
    row?.status === 'on' ? { status: 'restoring', progress: emptyProgress() } : {},
  );
}

export async function saveAwaySettings(householdId: string, userId: string, settings: AwaySettings): Promise<void> {
  await change(householdId, userId, 'settings', () => ({ settings }));
}

/** Una lectura por petición: la comparten la barra lateral y la portada. */
export const getAwayView = cache(async (householdId: string): Promise<AwayView> => {
  const [row, all] = await Promise.all([readRow(householdId), householdLights(householdId)]);
  const usable = all.filter((l) => l.entityId).map(({ id, name }) => ({ id, name }));
  const progress = readProgress(row);
  return {
    status: row?.status ?? 'off',
    settings: readSettings(row, usable.map((l) => l.id)),
    lights: usable,
    pending: progress.pending,
    camerasOffline: Object.values(progress.cameras)
      .filter((c) => c.offlineSince !== null)
      .map((c) => c.name),
  };
});
