import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  awaySettingsSchema,
  CAMERA_ALERT_AFTER_MS,
  defaultAwaySettings,
  heatingGap,
  lightShouldBeOn,
  lightWindow,
  scheduledHeating,
  watchCamera,
} from './away-mode-logic.ts';
import { addDays, madridInstant } from './madrid-time.ts';

const WINDOW = { lightStart: 20 * 60, lightEnd: 23 * 60 + 30 };
const days = Array.from({ length: 365 }, (_, i) => addDays('2027-01-01', i));

test('la luz se adelanta de 0 a 10 minutos y se apaga de 0 a 10 después, distinto cada día', () => {
  const early = new Set<number>();
  const late = new Set<number>();
  for (const day of days) {
    const { start, end } = lightWindow(WINDOW, 'lamp', day);
    early.add((madridInstant(day, 20).getTime() - start.getTime()) / 60_000);
    late.add((end.getTime() - madridInstant(day, 23, 30).getTime()) / 60_000);
  }
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.deepEqual([...early].sort((a, b) => a - b), all);
  assert.deepEqual([...late].sort((a, b) => a - b), all);
  const week = days.slice(0, 7).map((d) => lightWindow(WINDOW, 'lamp', d).start.getUTCMinutes());
  assert.ok(new Set(week).size > 2);
  // El mismo día siempre da las mismas horas: un reinicio no las cambia.
  assert.deepEqual(lightWindow(WINDOW, 'lamp', days[0]!), lightWindow(WINDOW, 'lamp', days[0]!));
});

test('dentro y fuera del tramo, todo el año (con cambios de hora)', () => {
  for (const day of days) {
    const on = (h: number, m: number) => lightShouldBeOn(WINDOW, 'lamp', madridInstant(day, h, m));
    assert.deepEqual([on(19, 49), on(20, 0), on(23, 29), on(23, 40), on(12, 0)], [false, true, true, false, false], day);
  }
});

test('un tramo que cruza la medianoche acaba al día siguiente', () => {
  const night = { lightStart: 20 * 60, lightEnd: 11 * 60 + 30 };
  const on = (h: number, m = 0) => lightShouldBeOn(night, 'lamp', madridInstant('2027-01-10', h, m));
  assert.deepEqual([on(2), on(11, 29), on(11, 40), on(15), on(20)], [true, true, false, false, true]);
});

test('un encendido justo después de medianoche puede adelantarse a la víspera', () => {
  const s = { lightStart: 2, lightEnd: 60 };
  const day = days.find((d) => lightWindow(s, 'lamp', d).start < madridInstant(d, 0))!;
  assert.equal(lightShouldBeOn(s, 'lamp', lightWindow(s, 'lamp', day).start), true);
});

test('ajustes: medios grados entre 15 y 28 y horas distintas', () => {
  const ok = defaultAwaySettings(['l']);
  assert.equal(awaySettingsSchema.safeParse(ok).success, true);
  for (const bad of [
    { heatingTemperature: 14.5 },
    { heatingTemperature: 28.5 },
    { heatingTemperature: 20.2 },
    { lightEnd: ok.lightStart },
    { lightStart: 1440 },
    { other: 1 },
  ]) {
    assert.equal(awaySettingsSchema.safeParse({ ...ok, ...bad }).success, false, JSON.stringify(bad));
  }
});

test('rutina vigente: la última que tocó, aunque fuera la semana pasada', () => {
  const row = (daysOfWeek: number[], startTime: string, temperature: number | null, hvacMode = 'heat', enabled = true) => ({
    daysOfWeek, startTime, temperature, hvacMode, enabled,
  });
  const rows = [row([0, 1, 2, 3, 4], '07:00', 21), row([0, 1, 2, 3, 4, 5, 6], '23:00', 17), row([5], '10:00', null, 'off')];
  // 2027-01-07 es jueves; el 9, sábado; el 10, domingo.
  assert.deepEqual(scheduledHeating(rows, madridInstant('2027-01-07', 12)), { mode: 'heat', target: 21 });
  assert.deepEqual(scheduledHeating(rows, madridInstant('2027-01-07', 6)), { mode: 'heat', target: 17 });
  assert.deepEqual(scheduledHeating(rows, madridInstant('2027-01-09', 12)), { mode: 'off' });
  assert.deepEqual(scheduledHeating([rows[0]!], madridInstant('2027-01-10', 12)), { mode: 'heat', target: 21 });
  assert.deepEqual(scheduledHeating([row([4], '08:00', 19)], madridInstant('2027-01-08', 7)), { mode: 'heat', target: 19 });
  assert.equal(scheduledHeating([row([0], '08:00', 19, 'heat', false)], new Date()), null);
});

test('calefacción: qué falta corregir', () => {
  const modes = ['off', 'auto', 'heat'];
  const hold = { mode: 'heat', target: 20 } as const;
  assert.deepEqual(heatingGap({ state: 'heat', target: 20, modes }, hold, 1), { mode: false, target: false });
  assert.deepEqual(heatingGap({ state: 'auto', target: 17, modes }, hold, 1), { mode: true, target: true });
  assert.deepEqual(heatingGap({ state: 'heat', target: 40, modes }, hold, 0.5), { mode: false, target: false });
  assert.deepEqual(heatingGap({ state: 'heat', target: 20, modes }, { mode: 'off' }, 1), { mode: true, target: false });
});

test('cámara: un aviso a los 15 minutos y otro al volver', () => {
  const t0 = 1_000_000;
  const first = watchCamera(undefined, 'Cam', false, t0);
  assert.equal(first.alert, null);
  const late = watchCamera(first.watch, 'Cam', false, t0 + CAMERA_ALERT_AFTER_MS);
  assert.equal(late.alert, 'offline');
  assert.equal(watchCamera(late.watch, 'Cam', false, t0 + 9 * CAMERA_ALERT_AFTER_MS).alert, null);
  assert.equal(watchCamera(late.watch, 'Cam', true, t0 + CAMERA_ALERT_AFTER_MS * 2).alert, 'recovered');
  assert.equal(watchCamera(first.watch, 'Cam', true, t0 + 60_000).alert, null);
});
