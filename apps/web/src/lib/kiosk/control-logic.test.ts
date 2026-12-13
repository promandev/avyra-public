import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatch,
  controlPatchSchema,
  DEFAULT_CONTROL,
  endScreenAway,
  startScreenAway,
  stepBrightness,
  effectiveControl,
  isOnline,
  nextBoundary,
  shouldPersist,
  statusSchema,
  type KioskStatus,
} from './control-logic.ts';

const at = (iso: string) => new Date(iso);
const epoch = (iso: string) => at(iso).getTime() / 1000;

const status: KioskStatus = {
  v: 1,
  battery: 50,
  charging: false,
  external: true,
  temperature: 28,
  screen: 'on',
  chargeControl: 'ok',
  appVersion: '0.1.0',
};

test('por defecto se apaga de 00:00 a 08:00', () => {
  assert.equal(DEFAULT_CONTROL.offStart, 0);
  assert.equal(DEFAULT_CONTROL.offEnd, 480);
});

test('el próximo límite es el siguiente inicio o fin, en hora de Madrid', () => {
  // 01:00 en Madrid (invierno, UTC+1) → 08:00 del mismo día
  assert.equal(nextBoundary(at('2026-12-13T00:00:00Z'), 0, 480), epoch('2026-12-13T07:00:00Z'));
  // 12:00 en Madrid → medianoche siguiente
  assert.equal(nextBoundary(at('2026-12-13T11:00:00Z'), 0, 480), epoch('2026-12-13T23:00:00Z'));
  assert.equal(nextBoundary(at('2026-12-13T11:00:00Z'), 300, 300), 0);
});

test('forzar la pantalla caduca en el siguiente límite', () => {
  const night = at('2026-12-13T00:00:00Z');
  const forced = applyPatch(DEFAULT_CONTROL, { screenOverride: 'on' }, night);
  assert.equal(forced.overrideUntil, epoch('2026-12-13T07:00:00Z'));
  assert.equal(effectiveControl(forced, at('2026-12-13T06:59:00Z')).screenOverride, 'on');
  assert.equal(effectiveControl(forced, at('2026-12-13T07:00:00Z')).screenOverride, 'auto');
  assert.equal(applyPatch(forced, { screenOverride: 'auto' }, night).overrideUntil, 0);
});

test('activar fuera de casa anula un forzado anterior', () => {
  const now = at('2026-12-13T11:00:00Z');
  const forced = applyPatch(DEFAULT_CONTROL, { screenOverride: 'on' }, now);
  const away = applyPatch(forced, { away: true }, now);
  assert.equal(away.screenOverride, 'auto');
  assert.equal(away.overrideUntil, 0);
  // pero se puede volver a forzar estando fuera
  assert.equal(applyPatch(away, { screenOverride: 'on' }, now).screenOverride, 'on');
});

test('cambiar el horario recalcula la caducidad y recargar sólo suma', () => {
  const now = at('2026-12-13T11:00:00Z');
  const forced = applyPatch(DEFAULT_CONTROL, { screenOverride: 'off' }, now);
  assert.equal(applyPatch(forced, { offStart: 23 * 60 }, now).overrideUntil, epoch('2026-12-13T22:00:00Z'));
  const reloaded = applyPatch(forced, { reload: true }, now);
  assert.equal(reloaded.reloadSeq, 1);
  assert.equal(reloaded.overrideUntil, forced.overrideUntil);
});

test('los cambios se validan y no admiten claves desconocidas', () => {
  assert.equal(controlPatchSchema.safeParse({ away: true }).success, true);
  for (const bad of [{}, { dayBrightness: 0 }, { offStart: 1440 }, { reloadSeq: 9 }, { away: 'yes' }]) {
    assert.equal(controlPatchSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test('el informe del iPad descarta los ajustes que traiga y rechaza lo mal formado', () => {
  const parsed = statusSchema.parse({ ...status, away: true, offStart: 1 });
  assert.deepEqual(parsed, status);
  for (const bad of [{ ...status, v: 2 }, { ...status, battery: 101 }, { ...status, screen: 'dim' }, null, 'hola']) {
    assert.equal(statusSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test('se escribe cada 15 minutos o ante un cambio, como mucho una vez por minuto', () => {
  const saved = { status, at: 0 };
  assert.equal(shouldPersist(undefined, status, 0), true);
  assert.equal(shouldPersist(saved, { ...status, battery: 49, charging: true }, 5 * 60_000), false);
  assert.equal(shouldPersist(saved, { ...status, screen: 'off' }, 30_000), false);
  assert.equal(shouldPersist(saved, { ...status, screen: 'off' }, 61_000), true);
  assert.equal(shouldPersist(saved, status, 15 * 60_000), true);
});

test('conectado si informó hace un minuto o menos', () => {
  assert.equal(isOnline(undefined, 0), false);
  assert.equal(isOnline(0, 60_000), true);
  assert.equal(isOnline(0, 60_001), false);
});

test('«Me voy» desde la pantalla se deshace con un toque; lo puesto desde Avyra no', () => {
  const now = new Date('2026-12-16T08:00:00Z');
  const forced = applyPatch(DEFAULT_CONTROL, { screenOverride: 'on' }, now);
  const gone = startScreenAway(forced, now);
  assert.equal(gone.away, true);
  assert.equal(gone.awayByScreen, true);
  assert.equal(gone.screenOverride, 'auto');
  assert.equal(gone.awaySeq, 1);

  const back = endScreenAway(gone, 1);
  assert.equal(back?.away, false);
  assert.equal(back?.awayByScreen, false);
  // Un aviso de vuelta atrasado no quita el «Me voy» siguiente.
  assert.equal(endScreenAway(startScreenAway(back!, now), 1), null);

  const remote = applyPatch(gone, { away: true }, now);
  assert.equal(remote.awayByScreen, false);
  assert.equal(endScreenAway(remote, 1), null);
  assert.equal(endScreenAway(applyPatch(DEFAULT_CONTROL, { away: true }, now), 0), null);
});

test('el informe puede dar por terminado un «Me voy», y nada más', () => {
  const report = { v: 1, battery: 50, charging: false, external: true, temperature: null, screen: 'on', chargeControl: 'absent', appVersion: '0.2.0' };
  assert.equal(statusSchema.parse({ ...report, awayEnded: 3, away: false }).awayEnded, 3);
  assert.equal('away' in statusSchema.parse({ ...report, away: false }), false);
  assert.equal(statusSchema.safeParse({ ...report, awayEnded: -1 }).success, false);
});

test('el brillo desde la pantalla va por escalones y respeta los mínimos de Avyra', () => {
  assert.equal(stepBrightness(80, 'up', false), 90);
  assert.equal(stepBrightness(85, 'down', false), 80);
  assert.equal(stepBrightness(100, 'up', false), 100);
  assert.equal(stepBrightness(5, 'down', false), 5);
  assert.equal(stepBrightness(5, 'down', true), 1);
  assert.equal(stepBrightness(1, 'up', true), 5);
});
