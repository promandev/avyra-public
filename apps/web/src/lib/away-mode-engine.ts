/**
 * Lleva la casa al estado que pide «Fuera de casa», o la devuelve al de antes.
 *
 * La base de datos guarda lo que se quiere y cada pasada corrige lo que falte;
 * activar, reintentar tras un fallo y seguir después de un reinicio son la misma
 * función. Los aparatos llegan por `AwayDeps` para poder probarlo sin ellos.
 */
import {
  awayHeatingWish,
  CAMERA_CHECK_EVERY_MS,
  heatingGap,
  isReadable,
  lightShouldBeOn,
  scheduledHeating,
  watchCamera,
  type AwayPending,
  type AwaySettings,
  type AwayStatus,
  type CameraWatch,
  type ClimateReading,
  type HeatingScheduleRow,
  type HeatingWish,
} from './away-mode-logic.ts';

export interface AwaySnapshot {
  /** Id de configuración de las automatizaciones que ha pausado este modo. */
  automations: string[];
  /** Cómo estaba cada termostato, en unidades de HA. */
  thermostats: Record<string, { state: string; target: number | null }>;
  /** Pantallas apagadas por este modo. `null`: aún no se han tocado. */
  hubs: string[] | null;
}

export interface AwayProgress {
  /** Último tramo ya aplicado a cada luz: dentro de él manda quien la toque a mano. */
  lights: Record<string, 'on' | 'off'>;
  cameras: Record<string, CameraWatch>;
  pending: AwayPending[];
}

export interface AwayState {
  status: AwayStatus;
  settings: AwaySettings;
  snapshot: AwaySnapshot;
  progress: AwayProgress;
}

export interface AwayAutomation {
  id: string;
  entityId: string;
  on: boolean;
}

export interface AwayThermostat {
  id: string;
  name: string;
  entityId: string;
  scale: number;
}

export interface AwayDeps {
  now(): number;
  save(state: AwayState): Promise<void>;
  thermostats(): Promise<AwayThermostat[]>;
  schedules(deviceId: string): Promise<HeatingScheduleRow[]>;
  /** Las que actúan sobre una entidad. Lanza si HA no contesta. */
  automationsFor(entityId: string): Promise<AwayAutomation[]>;
  /** Todas. Lanza si HA no contesta o aún está arrancando. */
  automations(): Promise<AwayAutomation[]>;
  setAutomation(entityId: string, on: boolean): Promise<void>;
  climate(entityId: string): Promise<ClimateReading | null>;
  setClimateMode(entityId: string, mode: HeatingWish['mode']): Promise<void>;
  setClimateTarget(entityId: string, haTemperature: number): Promise<void>;
  lights(ids: string[]): Promise<{ id: string; name: string; entityId: string }[]>;
  lightState(entityId: string): Promise<string | null>;
  setLight(entityId: string, on: boolean): Promise<void>;
  /** Una orden propia no debe volver como aviso al móvil. */
  silence(deviceId: string): void;
  holdHubs(): Promise<string[]>;
  releaseHubs(ids: string[]): Promise<void>;
  cameras(): Promise<{ id: string; name: string; answers: () => Promise<boolean> }[]>;
  notifyCamera(camera: { id: string; name: string }, alert: 'offline' | 'recovered'): Promise<void>;
}

/** Lo que no hace falta guardar: si se pierde, sólo se reintenta antes. */
export interface AwayMemory {
  /** Termostato → intentos fallidos seguidos y cuándo toca otro. */
  retry: Map<string, { failures: number; at: number }>;
  camerasCheckedAt: number;
}

export const newAwayMemory = (): AwayMemory => ({ retry: new Map(), camerasCheckedAt: 0 });

export const emptySnapshot = (): AwaySnapshot => ({ automations: [], thermostats: {}, hubs: null });
export const emptyProgress = (): AwayProgress => ({ lights: {}, cameras: {}, pending: [] });

const RETRY_SLOW_MS = 5 * 60_000;

/**
 * Ordena a un termostato lo que le falte. `true` si queda como se pide. Un
 * aparato que rechaza la orden dos veces pasa a reintentarse cada 5 minutos.
 */
async function applyHeating(
  deps: AwayDeps,
  memory: AwayMemory,
  thermostat: AwayThermostat,
  reading: ClimateReading,
  wish: HeatingWish,
): Promise<boolean> {
  const gap = heatingGap(reading, wish, thermostat.scale);
  if (!gap.mode && !gap.target) {
    memory.retry.delete(thermostat.id);
    return true;
  }
  const retry = memory.retry.get(thermostat.id);
  if (retry && deps.now() < retry.at) return false;

  let done = false;
  try {
    deps.silence(thermostat.id);
    if (gap.mode) await deps.setClimateMode(thermostat.entityId, wish.mode);
    if (wish.mode === 'heat' && wish.target !== null) {
      await deps.setClimateTarget(thermostat.entityId, Number((wish.target / thermostat.scale).toFixed(2)));
    }
    const after = await deps.climate(thermostat.entityId);
    if (isReadable(after)) {
      const left = heatingGap(after, wish, thermostat.scale);
      done = !left.mode && !left.target;
    }
  } catch {
    // Queda pendiente: lo dice la hoja de ajustes y lo repite la próxima pasada.
  }
  if (done) {
    memory.retry.delete(thermostat.id);
  } else {
    const failures = (retry?.failures ?? 0) + 1;
    memory.retry.set(thermostat.id, { failures, at: deps.now() + (failures > 1 ? RETRY_SLOW_MS : 0) });
  }
  return done;
}

async function holdHeating(state: AwayState, deps: AwayDeps, memory: AwayMemory): Promise<AwayPending[]> {
  const wish = awayHeatingWish(state.settings);
  const pending: AwayPending[] = [];
  // De uno en uno: un corte a medias deja siempre la foto guardada antes que la orden.
  for (const thermostat of await deps.thermostats()) {
    try {
      const running = (await deps.automationsFor(thermostat.entityId)).filter((a) => a.on);
      const added = running.filter((a) => !state.snapshot.automations.includes(a.id));
      if (added.length > 0) {
        state.snapshot.automations.push(...added.map((a) => a.id));
        await deps.save(state);
      }
      for (const automation of running) await deps.setAutomation(automation.entityId, false);
    } catch {
      pending.push({ part: 'schedules', name: thermostat.name });
    }

    const reading = await deps.climate(thermostat.entityId);
    if (!isReadable(reading)) {
      pending.push({ part: 'heating', name: thermostat.name });
      continue;
    }
    if (!state.snapshot.thermostats[thermostat.id]) {
      state.snapshot.thermostats[thermostat.id] = { state: reading.state, target: reading.target };
      await deps.save(state);
    }
    if (!(await applyHeating(deps, memory, thermostat, reading, wish))) {
      pending.push({ part: 'heating', name: thermostat.name });
    }
  }
  return pending;
}

async function holdLights(state: AwayState, deps: AwayDeps): Promise<AwayPending[]> {
  const now = new Date(deps.now());
  const phaseOf = (id: string) => (lightShouldBeOn(state.settings, id, now) ? 'on' : 'off');
  const applied = state.progress.lights;
  for (const id of Object.keys(applied)) {
    if (!state.settings.lightIds.includes(id)) delete applied[id];
  }
  const due = state.settings.lightIds.filter((id) => applied[id] !== phaseOf(id));
  if (due.length === 0) return [];

  const pending: AwayPending[] = [];
  await Promise.all(
    (await deps.lights(due)).map(async (light) => {
      const phase = phaseOf(light.id);
      try {
        let current = await deps.lightState(light.entityId);
        // HA acepta órdenes para un aparato sin conexión y no hace nada: se lee antes y después.
        if (current !== phase && current !== null && current !== 'unavailable') {
          deps.silence(light.id);
          await deps.setLight(light.entityId, phase === 'on');
          current = await deps.lightState(light.entityId);
        }
        if (current === phase) {
          applied[light.id] = phase;
          return;
        }
      } catch {
        // Pendiente.
      }
      pending.push({ part: 'lights', name: light.name });
    }),
  );
  return pending;
}

async function holdHubs(state: AwayState, deps: AwayDeps): Promise<AwayPending[]> {
  if (state.snapshot.hubs !== null) return [];
  state.snapshot.hubs = await deps.holdHubs();
  await deps.save(state);
  return [];
}

async function checkCameras(state: AwayState, deps: AwayDeps, memory: AwayMemory): Promise<AwayPending[]> {
  if (deps.now() - memory.camerasCheckedAt < CAMERA_CHECK_EVERY_MS) return [];
  memory.camerasCheckedAt = deps.now();
  const watched: AwayProgress['cameras'] = {};
  await Promise.all(
    (await deps.cameras()).map(async (camera) => {
      const answers = await camera.answers().catch(() => false);
      const { watch, alert } = watchCamera(state.progress.cameras[camera.id], camera.name, answers, deps.now());
      watched[camera.id] = watch;
      if (alert) await deps.notifyCamera(camera, alert).catch(() => undefined);
    }),
  );
  state.progress.cameras = watched;
  return [];
}

async function restoreAutomations(state: AwayState, deps: AwayDeps): Promise<AwayPending[]> {
  if (state.snapshot.automations.length === 0) return [];
  const existing = new Map((await deps.automations()).map((a) => [a.id, a]));
  const left: string[] = [];
  for (const id of state.snapshot.automations) {
    const automation = existing.get(id);
    // Borrada mientras tanto: no hay nada que reanudar.
    if (!automation || automation.on) continue;
    try {
      await deps.setAutomation(automation.entityId, true);
    } catch {
      left.push(id);
    }
  }
  state.snapshot.automations = left;
  return left.length > 0 ? [{ part: 'schedules', name: '' }] : [];
}

async function restoreHeating(state: AwayState, deps: AwayDeps, memory: AwayMemory): Promise<AwayPending[]> {
  const saved = state.snapshot.thermostats;
  if (Object.keys(saved).length === 0) return [];
  const pending: AwayPending[] = [];
  const thermostats = await deps.thermostats();
  for (const id of Object.keys(saved)) {
    const thermostat = thermostats.find((t) => t.id === id);
    if (!thermostat) {
      delete saved[id];
      continue;
    }
    const before = saved[id]!;
    const wish: HeatingWish =
      scheduledHeating(await deps.schedules(id), new Date(deps.now())) ??
      (before.state === 'off' || before.state === 'auto'
        ? { mode: before.state }
        : { mode: 'heat', target: before.target === null ? null : before.target * thermostat.scale });
    const reading = await deps.climate(thermostat.entityId);
    if (isReadable(reading) && (await applyHeating(deps, memory, thermostat, reading, wish))) delete saved[id];
    else pending.push({ part: 'heating', name: thermostat.name });
  }
  return pending;
}

async function restoreHubs(state: AwayState, deps: AwayDeps): Promise<AwayPending[]> {
  if (state.snapshot.hubs?.length) await deps.releaseHubs(state.snapshot.hubs);
  state.snapshot.hubs = null;
  return [];
}

export interface AwayEvent {
  type: 'paused' | 'light' | 'camera_offline' | 'camera_back' | 'pending' | 'resolved' | 'restored';
  detail: Record<string, unknown>;
}

/** Qué ha cambiado en una pasada, para el registro. */
export function awayEvents(before: AwayState, after: AwayState): AwayEvent[] {
  const events: AwayEvent[] = [];
  const paused = after.snapshot.automations.filter((id) => !before.snapshot.automations.includes(id));
  if (paused.length > 0) events.push({ type: 'paused', detail: { automations: paused } });

  for (const [id, phase] of Object.entries(after.progress.lights)) {
    if (before.progress.lights[id] !== phase) events.push({ type: 'light', detail: { id, phase } });
  }
  for (const [id, { name, offlineSince }] of Object.entries(after.progress.cameras)) {
    const wasOffline = (before.progress.cameras[id]?.offlineSince ?? null) !== null;
    if ((offlineSince !== null) !== wasOffline) {
      events.push({ type: wasOffline ? 'camera_back' : 'camera_offline', detail: { id, name } });
    }
  }
  const missing = (from: AwayPending[], other: AwayPending[]) =>
    from.filter((p) => !other.some((o) => o.part === p.part && o.name === p.name));
  for (const p of missing(after.progress.pending, before.progress.pending)) events.push({ type: 'pending', detail: { ...p } });
  for (const p of missing(before.progress.pending, after.progress.pending)) events.push({ type: 'resolved', detail: { ...p } });
  if (before.status === 'restoring' && after.status === 'off') events.push({ type: 'restored', detail: {} });
  return events;
}

/** Una pasada. Modifica `state` y lo guarda sólo si ha cambiado. */
export async function convergeAway(state: AwayState, deps: AwayDeps, memory: AwayMemory): Promise<void> {
  if (state.status === 'off') return;
  const before = JSON.stringify(state);

  const parts: [AwayPending['part'], Promise<AwayPending[]>][] =
    state.status === 'on'
      ? [
          ['heating', holdHeating(state, deps, memory)],
          ['lights', holdLights(state, deps)],
          ['hub', holdHubs(state, deps)],
        ]
      : [
          ['schedules', restoreAutomations(state, deps)],
          ['heating', restoreHeating(state, deps, memory)],
          ['hub', restoreHubs(state, deps)],
        ];
  const cameras = state.status === 'on' ? checkCameras(state, deps, memory) : Promise.resolve([]);

  // Una parte que falla no detiene a las demás.
  const results = await Promise.all(
    parts.map(([part, work]) => work.catch((): AwayPending[] => [{ part, name: '' }])),
  );
  await cameras.catch(() => undefined);
  state.progress.pending = results.flat();

  if (state.status === 'restoring' && state.progress.pending.length === 0) {
    state.status = 'off';
    state.snapshot = emptySnapshot();
    state.progress = emptyProgress();
  }
  if (JSON.stringify(state) !== before) await deps.save(state);
}
