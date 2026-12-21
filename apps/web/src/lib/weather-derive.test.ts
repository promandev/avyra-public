import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  aqiCategory,
  compassPoint,
  dominantPollutant,
  feelsLikeReason,
  groupHoursByDate,
  heroTone,
  pollenSummary,
  pressureTrend,
  rainAround,
  rangePosition,
  rangeScale,
  slotSunEvents,
  splitDuration,
  uvCategory,
  uvProtectionWindow,
  visibilityCategory,
} from './weather-derive.ts';
import { skyPhase } from './kiosk/sky.ts';

const hourStamp = (date: string, h: number) => `${date}T${String(h).padStart(2, '0')}:00`;

test('las horas se agrupan por fecha local y se ignoran las de fechas no pedidas', () => {
  const hours = [
    { time: hourStamp('2026-12-20', 23) },
    { time: hourStamp('2026-12-21', 0) },
    { time: hourStamp('2026-12-21', 1) },
    { time: hourStamp('2026-12-22', 0) },
  ];
  const grouped = groupHoursByDate(hours, ['2026-12-21', '2026-12-22']);
  assert.deepEqual(Object.keys(grouped), ['2026-12-21', '2026-12-22']);
  assert.equal(grouped['2026-12-21']!.length, 2);
  assert.equal(grouped['2026-12-22']!.length, 1);
});

test('la lluvia suma las 24 h anteriores y las 24 siguientes, con la actual en las siguientes', () => {
  const hours = Array.from({ length: 72 }, (_, i) => ({ precipitation: i < 24 ? 0 : i < 48 ? 0.25 : 0 }));
  assert.deepEqual(rainAround(hours, 24), { last: 0, next: 6 });
  assert.deepEqual(rainAround(hours, 48), { last: 6, next: 0 });
});

test('sin horas pasadas suficientes la lluvia anterior suma lo que haya', () => {
  const hours = Array.from({ length: 30 }, () => ({ precipitation: 1 }));
  assert.deepEqual(rainAround(hours, 5), { last: 5, next: 24 });
});

test('la presión baja 2 hPa en tres horas: tendencia a la baja; 1 hPa es estable', () => {
  const p = (values: number[]) => values.map((pressure) => ({ pressure }));
  assert.equal(pressureTrend(p([1015, 1014, 1014, 1013]), 0), 'falling');
  assert.equal(pressureTrend(p([1015, 1015, 1016, 1017]), 0), 'rising');
  assert.equal(pressureTrend(p([1015, 1016, 1016, 1016]), 0), 'steady');
  assert.equal(pressureTrend(p([1015]), 0), 'steady');
});

test('las barras de diez días comparten escala', () => {
  const scale = rangeScale([
    { tempMin: 6, tempMax: 14 },
    { tempMin: 4, tempMax: 12 },
    { tempMin: 9, tempMax: 18 },
  ]);
  assert.deepEqual(scale, { min: 4, max: 18 });
  assert.equal(rangePosition(4, scale), 0);
  assert.equal(rangePosition(18, scale), 1);
  assert.equal(rangePosition(11, scale), 0.5);
  assert.equal(rangePosition(30, scale), 1);
});

test('un único día plano no divide entre cero', () => {
  const scale = rangeScale([{ tempMin: 10, tempMax: 10 }]);
  assert.ok(scale.max > scale.min);
  assert.equal(rangePosition(10, scale), 0.5);
});

test('categorías de UV, visibilidad y aire', () => {
  assert.deepEqual([0, 2.4, 3, 6, 8, 11].map(uvCategory), ['low', 'low', 'moderate', 'high', 'veryHigh', 'extreme']);
  assert.deepEqual([500, 2000, 8000, 24000].map(visibilityCategory), ['fog', 'poor', 'moderate', 'clear']);
  assert.deepEqual(
    [10, 36, 55, 70, 95, 140].map(aqiCategory),
    ['good', 'fair', 'moderate', 'poor', 'veryPoor', 'extremelyPoor'],
  );
});

test('el contaminante dominante es el de mayor subíndice', () => {
  assert.equal(dominantPollutant({ pm2_5: 22, pm10: 15, no2: 36, o3: 16, so2: 3 }), 'no2');
  assert.equal(dominantPollutant({ pm2_5: null, pm10: null, no2: null, o3: null, so2: null }), null);
});

test('polen: sin datos es zona sin cobertura; con datos gana el nivel más alto', () => {
  const empty = { alder: [], birch: [], grass: [], mugwort: [], olive: [], ragweed: [] };
  assert.equal(pollenSummary({ ...empty, grass: [null, null] }), null);
  assert.deepEqual(pollenSummary({ ...empty, grass: [0, 0.2], olive: [0.1] }), { type: null, value: 0, level: 'none' });
  // 30 de gramíneas es moderado; 25 de ambrosía ya es alto.
  assert.deepEqual(pollenSummary({ ...empty, grass: [12, 30], ragweed: [25] }), {
    type: 'ragweed',
    value: 25,
    level: 'high',
  });
});

test('la sensación térmica explica su diferencia', () => {
  assert.equal(feelsLikeReason(10, 11, 50, 5), 'similar');
  assert.equal(feelsLikeReason(7, 3, 80, 18), 'wind');
  assert.equal(feelsLikeReason(7, 4, 80, 4), 'colder');
  assert.equal(feelsLikeReason(30, 34, 70, 5), 'humidity');
  assert.equal(feelsLikeReason(30, 33, 30, 5), 'warmer');
});

test('el rumbo del viento cae en ocho puntos', () => {
  assert.deepEqual([0, 44, 90, 200, 243, 350, -10, 720].map(compassPoint), ['N', 'NE', 'E', 'S', 'SW', 'N', 'N', 'N']);
});

test('amanecer y ocaso caen detrás de su hora en la tira y se descartan los pasados', () => {
  const hours = Array.from({ length: 24 }, (_, i) => {
    const h = 14 + i;
    return { time: hourStamp(h < 24 ? '2026-12-21' : '2026-12-22', h % 24) };
  });
  const days = [
    { sunrise: '2026-12-21T08:33', sunset: '2026-12-21T17:52' },
    { sunrise: '2026-12-22T08:34', sunset: '2026-12-22T17:53' },
  ];
  assert.deepEqual(slotSunEvents(hours, days, '2026-12-21T14:10'), [
    { kind: 'sunset', time: '17:52', afterIndex: 3 },
    { kind: 'sunrise', time: '08:34', afterIndex: 18 },
  ]);
});

test('el ocaso de hoy ya pasado no aparece; el de mañana sí si cae en la última hora', () => {
  const hours = Array.from({ length: 24 }, (_, i) => {
    const h = 18 + i;
    return { time: hourStamp(h < 24 ? '2026-12-21' : '2026-12-22', h % 24) };
  });
  const days = [
    { sunrise: '2026-12-21T08:33', sunset: '2026-12-21T17:52' },
    { sunrise: '2026-12-22T08:34', sunset: '2026-12-22T17:53' },
  ];
  assert.deepEqual(slotSunEvents(hours, days, '2026-12-21T18:05'), [
    { kind: 'sunrise', time: '08:34', afterIndex: 14 },
    { kind: 'sunset', time: '17:53', afterIndex: 23 },
  ]);
});

test('duración del día en horas y minutos', () => {
  assert.deepEqual(splitDuration(33424), { hours: 9, minutes: 17 });
  assert.deepEqual(splitDuration(-5), { hours: 0, minutes: 0 });
});

test('franja de protección UV: de la primera hora con UV ≥ 3 al final de la última', () => {
  const day = [9, 10, 11, 12, 13, 14, 15, 16].map((h, i) => ({
    time: hourStamp('2026-06-21', h),
    uvIndex: [1, 2.6, 4, 6, 7, 5, 3.2, 1.4][i]!,
  }));
  assert.deepEqual(uvProtectionWindow(day), { from: '10:00', to: '16:00' });
  assert.equal(uvProtectionWindow([{ time: hourStamp('2026-12-21', 13), uvIndex: 2.4 }]), null);
});

test('heroTone: la fase del día manda con cielo despejado y el tiempo, si no', () => {
  // Madrid en diciembre: amanecer 08:34, ocaso 17:51.
  const at = (hhmm: string) => skyPhase(hhmm, '08:34', '17:51');
  assert.equal(heroTone(at('13:00'), 'clear'), 'day');
  assert.equal(heroTone(at('08:40'), 'clear'), 'twilight');
  assert.equal(heroTone(at('17:30'), 'partly'), 'twilight');
  assert.equal(heroTone(at('19:15'), 'partly'), 'night');
  assert.equal(heroTone(at('03:00'), 'clear'), 'night');
  assert.equal(heroTone(at('13:00'), 'rain'), 'rain');
  assert.equal(heroTone(at('23:00'), 'storm'), 'rain');
  assert.equal(heroTone(at('23:00'), 'snow'), 'snow');
  assert.equal(heroTone(at('13:00'), 'fog'), 'cloudy');
});
