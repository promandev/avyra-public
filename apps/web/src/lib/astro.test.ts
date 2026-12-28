import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  findRiseSet,
  formatMinute,
  localDay,
  moonInfo,
  moonLitPath,
  moonPhaseKey,
  nearHorizon,
  sunArc,
} from './astro.ts';

// Madrid aproximado y Sídney aproximado: ciudades genéricas, no la casa.
const MADRID = { lat: 40.42, lon: -3.7 };
const SYDNEY = { lat: -33.87, lon: 151.21 };

test('amanecer y anochecer, pero no mediodía ni noche cerrada', () => {
  const near = (iso: string) => nearHorizon(new Date(iso), MADRID.lat, MADRID.lon);
  assert.equal(near('2026-12-28T07:50:00Z'), true);
  assert.equal(near('2026-12-28T17:10:00Z'), true);
  assert.equal(near('2026-12-28T12:30:00Z'), false);
  assert.equal(near('2026-12-28T19:25:00Z'), false);
  assert.equal(near('2026-12-28T03:00:00Z'), false);
});

test('el día local se cuenta desde la medianoche del hogar, no la del servidor', () => {
  // 23:30 UTC del 21 son las 00:30 del 22 en Madrid (UTC+1).
  const day = localDay(new Date('2026-12-21T23:30:00Z'), 3600);
  assert.equal(day.date, '2026-12-22');
  assert.equal(new Date(day.midnight).toISOString(), '2026-12-21T23:00:00.000Z');
});

test('luna llena conocida: 14 de marzo de 2025 (eclipse total)', () => {
  const before = moonInfo(new Date('2025-03-10T12:00:00Z'), MADRID.lat, MADRID.lon, 3600);
  assert.equal(before.nextFull.date, '2025-03-14');
  assert.equal(before.nextFull.days, 4);

  const atFull = moonInfo(new Date('2025-03-14T06:55:00Z'), MADRID.lat, MADRID.lon, 3600);
  assert.equal(atFull.phaseKey, 'full');
  assert.ok(atFull.illumination >= 99, `illumination ${atFull.illumination}`);
});

test('luna nueva conocida: 29 de marzo de 2025 (eclipse parcial de sol)', () => {
  const info = moonInfo(new Date('2025-03-29T10:58:00Z'), MADRID.lat, MADRID.lon, 3600);
  assert.equal(info.phaseKey, 'new');
  assert.ok(info.illumination <= 1, `illumination ${info.illumination}`);
});

test('bandas de fase', () => {
  assert.deepEqual(
    [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 0.99].map(moonPhaseKey),
    ['new', 'waxingCrescent', 'firstQuarter', 'waxingGibbous', 'full', 'waningGibbous', 'lastQuarter', 'waningCrescent', 'new'],
  );
});

test('en un mes hay algún día sin salida de luna y alguno sin puesta', () => {
  let noRise = 0;
  let noSet = 0;
  for (let d = 0; d < 31; d++) {
    const info = moonInfo(new Date(Date.UTC(2026, 0, 1 + d, 12)), MADRID.lat, MADRID.lon, 3600);
    if (info.rise === null) noRise++;
    if (info.set === null) noSet++;
    if (info.rise) assert.match(info.rise, /^\d{2}:\d{2}$/);
    if (info.set) assert.match(info.set, /^\d{2}:\d{2}$/);
  }
  assert.ok(noRise >= 1, 'algún día sin salida');
  assert.ok(noSet >= 1, 'algún día sin puesta');
});

test('cruces del horizonte en series sintéticas', () => {
  const series = (alts: number[]) => alts.map((altitude, i) => ({ minute: i * 60, altitude }));
  assert.deepEqual(findRiseSet(series([-10, -5, 5, 10, 5, -5]), 0), { rise: 90, set: 270 });
  assert.deepEqual(findRiseSet(series([5, 10, 20, 10]), 0), { rise: null, set: null });
  assert.deepEqual(findRiseSet(series([10, 5, -5, -10]), 0), { rise: null, set: 90 });
});

test('hemisferio sur: la marca existe y la creciente se ilumina por el otro lado', () => {
  const south = moonInfo(new Date('2025-03-10T12:00:00Z'), SYDNEY.lat, SYDNEY.lon, 39600);
  assert.equal(south.south, true);
  assert.equal(moonInfo(new Date('2025-03-10T12:00:00Z'), MADRID.lat, MADRID.lon, 3600).south, false);

  // Creciente al 20 %: en el norte el borde iluminado se traza hacia la derecha (sweep 1).
  const north = moonLitPath(0.15, 10, false);
  const mirrored = moonLitPath(0.15, 10, true);
  assert.match(north, /^M 10 0 A 10 10 0 0 1 10 20 /);
  assert.match(mirrored, /^M 10 0 A 10 10 0 0 0 10 20 /);
});

test('cuarto creciente: el terminador es una recta (semieje 0)', () => {
  assert.match(moonLitPath(0.25, 10, false), / A 0 10 0 0 \d 10 0 Z$/);
});

test('arcos del sol y la luna cubren el día local entero', () => {
  const sun = sunArc(new Date('2026-06-21T12:00:00Z'), MADRID.lat, MADRID.lon, 7200);
  assert.equal(sun.arc[0]!.minute, 0);
  assert.equal(sun.arc.at(-1)!.minute, 24 * 60);
  // Mediodía de junio en Madrid: el sol va muy alto; a medianoche, bajo el horizonte.
  assert.ok(sun.now.altitude > 60, `altitude ${sun.now.altitude}`);
  assert.ok(sun.arc[0]!.altitude < 0);
});

test('formato de minutos', () => {
  assert.equal(formatMinute(0), '00:00');
  assert.equal(formatMinute(1072.6), '17:53');
  assert.equal(formatMinute(1440), '00:00');
});
