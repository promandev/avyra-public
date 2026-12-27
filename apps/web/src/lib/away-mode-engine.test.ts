import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  awayEvents,
  convergeAway,
  emptyProgress,
  emptySnapshot,
  newAwayMemory,
  type AwayDeps,
  type AwayState,
} from './away-mode-engine.ts';
import { defaultAwaySettings, type AwaySettings, type HeatingScheduleRow } from './away-mode-logic.ts';
import { madridInstant } from './madrid-time.ts';

const MODES = ['off', 'auto', 'heat'];

/** Una casa de mentira: un termostato, una lámpara, una pantalla y una cámara. */
function house(at = madridInstant('2027-01-07', 12)) {
  const h = {
    now: at.getTime(),
    haDown: false,
    climateFails: false,
    climate: { state: 'heat', target: 21 as number | null },
    automations: [
      { id: 'night', entityId: 'automation.night', on: true },
      { id: 'paused', entityId: 'automation.paused', on: false },
    ],
    lamp: 'off',
    schedules: [] as HeatingScheduleRow[],
    hubsHeld: 0,
    released: [] as string[],
    cameraAnswers: true,
    alerts: [] as string[],
    commands: [] as string[],
    saved: null as AwayState | null,
    saves: 0,
  };
  const up = () => {
    if (h.haDown) throw new Error('HA down');
  };
  const deps: AwayDeps = {
    now: () => h.now,
    save: async (s) => { h.saved = structuredClone(s); h.saves++; },
    thermostats: async () => [{ id: 't', name: 'Termostato', entityId: 'climate.t', scale: 1 }],
    schedules: async () => h.schedules,
    automationsFor: async () => { up(); return h.automations.map((a) => ({ ...a })); },
    automations: async () => { up(); return h.automations.map((a) => ({ ...a })); },
    setAutomation: async (id, on) => {
      up();
      // La foto tiene que estar guardada antes de pausar nada.
      if (!on) assert.ok(h.saved?.snapshot.automations.some((x) => `automation.${x}` === id));
      h.automations.find((a) => a.entityId === id)!.on = on;
      h.commands.push(`${id}:${on}`);
    },
    climate: async () => (h.haDown ? null : { ...h.climate, modes: MODES }),
    setClimateMode: async (_, mode) => {
      up();
      h.commands.push(`mode:${mode}`);
      if (h.climateFails) throw new Error('500');
      h.climate.state = mode;
    },
    setClimateTarget: async (_, t) => {
      up();
      h.commands.push(`target:${t}`);
      if (h.climateFails) throw new Error('500');
      h.climate.target = t;
    },
    lights: async (ids) => (ids.includes('l') ? [{ id: 'l', name: 'Lámpara', entityId: 'switch.l' }] : []),
    lightState: async () => (h.haDown ? null : h.lamp),
    setLight: async (_, on) => { up(); h.commands.push(`lamp:${on}`); h.lamp = on ? 'on' : 'off'; },
    silence: () => undefined,
    holdHubs: async () => { h.hubsHeld++; return ['hub']; },
    releaseHubs: async (ids) => { h.released.push(...ids); },
    cameras: async () => [{ id: 'c', name: 'Salón', answers: async () => h.cameraAnswers }],
    notifyCamera: async (_, alert) => { h.alerts.push(alert); },
  };
  const memory = newAwayMemory();
  const state: AwayState = {
    status: 'on',
    settings: defaultAwaySettings(['l']),
    snapshot: emptySnapshot(),
    progress: emptyProgress(),
  };
  const pass = async (minutes = 1) => {
    h.commands = [];
    await convergeAway(state, deps, memory);
    h.now += minutes * 60_000;
    return h.commands;
  };
  const set = (s: Partial<AwaySettings>) => Object.assign(state.settings, s);
  return { h, state, pass, set };
}

test('activar pausa las rutinas, fija la temperatura y apaga la pantalla; después no repite órdenes', async () => {
  const { h, state, pass } = house();
  await pass();
  assert.deepEqual(h.climate, { state: 'heat', target: 20 });
  assert.deepEqual(h.automations.map((a) => a.on), [false, false]);
  assert.deepEqual(state.snapshot, {
    automations: ['night'],
    thermostats: { t: { state: 'heat', target: 21 } },
    hubs: ['hub'],
  });
  assert.deepEqual(state.progress.pending, []);
  const saves = h.saves;
  assert.deepEqual(await pass(), []);
  assert.equal(h.saves, saves);
  assert.equal(h.hubsHeld, 1);
});

test('verano: apagada, y el programa interno del aparato se quita', async () => {
  const { h, pass, set } = house();
  h.climate = { state: 'auto', target: 17 };
  await pass();
  assert.deepEqual(h.climate, { state: 'heat', target: 20 });
  set({ heatingOff: true });
  assert.deepEqual(await pass(), ['mode:off']);
});

test('si algo mueve la temperatura, se corrige; una rutina guardada fuera se pausa', async () => {
  const { h, state, pass } = house();
  await pass();
  h.climate.target = 17;
  h.automations.push({ id: 'new', entityId: 'automation.new', on: true });
  await pass();
  assert.equal(h.climate.target, 20);
  assert.equal(h.automations[2]!.on, false);
  assert.deepEqual(state.snapshot.automations, ['night', 'new']);
  // La foto sigue siendo la de antes de salir.
  assert.equal(state.snapshot.thermostats.t!.target, 21);
});

test('volver: reanuda sólo lo que pausó y deja la calefacción como estaba', async () => {
  const { h, state, pass } = house();
  await pass();
  state.status = 'restoring';
  await pass();
  assert.deepEqual(h.automations.map((a) => a.on), [true, false]);
  assert.deepEqual(h.climate, { state: 'heat', target: 21 });
  assert.deepEqual(h.released, ['hub']);
  assert.equal(state.status, 'off');
  assert.equal(h.saved!.status, 'off');
  assert.deepEqual(await pass(), []);
});

test('volver con rutinas: pone lo que toca a esa hora', async () => {
  const { h, state, pass } = house();
  h.schedules = [{ daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', temperature: 22, hvacMode: 'heat', enabled: true }];
  await pass();
  state.status = 'restoring';
  await pass();
  assert.equal(h.climate.target, 22);
});

test('HA caído al volver: queda pendiente y se termina cuando vuelve', async () => {
  const { h, state, pass } = house();
  await pass();
  h.haDown = true;
  state.status = 'restoring';
  await pass();
  assert.equal(state.status, 'restoring');
  assert.deepEqual(state.progress.pending.map((p) => p.part).sort(), ['heating', 'schedules']);
  h.haDown = false;
  await pass();
  assert.equal(state.status, 'off');
  assert.equal(h.automations[0]!.on, true);
  assert.equal(h.climate.target, 21);
});

test('HA caído al activar: lo demás se aplica y la foto se toma cuando se puede leer', async () => {
  const { h, state, pass } = house();
  h.haDown = true;
  await pass();
  assert.deepEqual(state.snapshot.hubs, ['hub']);
  assert.deepEqual(state.snapshot.thermostats, {});
  assert.ok(state.progress.pending.some((p) => p.part === 'heating'));
  h.haDown = false;
  await pass();
  assert.deepEqual(state.snapshot.thermostats.t, { state: 'heat', target: 21 });
  assert.deepEqual(state.progress.pending, []);
});

test('un termostato que rechaza órdenes se reintenta cada 5 minutos, no cada minuto', async () => {
  const { h, state, pass } = house();
  h.climateFails = true;
  const sent = [];
  for (let i = 0; i < 12; i++) sent.push((await pass()).filter((c) => c.startsWith('target')).length);
  assert.deepEqual(sent, [1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(state.progress.pending, [{ part: 'heating', name: 'Termostato' }]);
});

test('lámpara: se enciende a su hora, respeta la mano y se apaga al final', async () => {
  const { h, pass } = house(madridInstant('2027-01-07', 19, 45));
  await pass(15);
  assert.equal(h.lamp, 'off');
  assert.ok((await pass(60)).includes('lamp:true'));
  h.lamp = 'off'; // alguien la apaga a mano
  assert.deepEqual(await pass(160), []);
  h.lamp = 'on';
  assert.deepEqual(await pass(), ['lamp:false']); // 23:40
});

test('lámpara sin conexión: se reintenta hasta que contesta', async () => {
  const { h, state, pass } = house(madridInstant('2027-01-07', 21));
  h.lamp = 'unavailable';
  await pass();
  assert.deepEqual(state.progress.pending, [{ part: 'lights', name: 'Lámpara' }]);
  h.lamp = 'off';
  assert.ok((await pass()).includes('lamp:true'));
  assert.deepEqual(state.progress.pending, []);
});

test('cámara caída: se nombra enseguida, avisa a los 15 minutos y al volver', async () => {
  const { h, state, pass } = house();
  h.cameraAnswers = false;
  await pass();
  assert.notEqual(state.progress.cameras.c!.offlineSince, null);
  for (let i = 0; i < 30; i++) await pass();
  assert.deepEqual(h.alerts, ['offline']);
  h.cameraAnswers = true;
  for (let i = 0; i < 6; i++) await pass();
  assert.deepEqual(h.alerts, ['offline', 'recovered']);
});

test('registro: sólo apunta lo que cambia de una pasada a otra', () => {
  const base: AwayState = {
    status: 'on',
    settings: defaultAwaySettings(['l']),
    snapshot: emptySnapshot(),
    progress: { ...emptyProgress(), cameras: { c: { name: 'Salón', offlineSince: null, alerted: false } } },
  };
  assert.deepEqual(awayEvents(base, structuredClone(base)), []);

  const worse = structuredClone(base);
  worse.snapshot.automations = ['night'];
  worse.progress.lights = { l: 'on' };
  worse.progress.cameras.c!.offlineSince = 1;
  worse.progress.pending = [{ part: 'heating', name: 'Termostato' }];
  assert.deepEqual(awayEvents(base, worse).map((e) => e.type), ['paused', 'light', 'camera_offline', 'pending']);

  // Al terminar se vacía todo: eso no es que la cámara haya vuelto.
  const done: AwayState = { ...base, status: 'off', progress: emptyProgress() };
  assert.deepEqual(awayEvents({ ...worse, status: 'restoring' }, done).map((e) => e.type), ['resolved', 'restored']);
});
