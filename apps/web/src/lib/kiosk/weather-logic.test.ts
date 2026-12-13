import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WeatherData } from '../weather';
import { indoorSummary, toWeatherView, wmoToIcon } from './weather-logic.ts';

test('cada código WMO cae en un cielo conocido', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 45, 53, 57, 61, 67, 73, 80, 86, 95].map(wmoToIcon),
    ['clear', 'clear', 'partly', 'cloudy', 'fog', 'drizzle', 'drizzle', 'rain', 'rain', 'snow', 'rain', 'snow', 'storm'],
  );
});

test('el parte se recorta a 12 horas y 7 días, con sol o luna según la hora', () => {
  const day = (n: number) => ({
    date: `2026-12-${16 + n}`,
    weatherCode: 3,
    tempMax: 12,
    tempMin: 4,
    precipitationSum: 0,
    precipitationProbability: 10,
    uvIndex: 1,
    sunrise: `2026-12-${16 + n}T08:31`,
    sunset: `2026-12-${16 + n}T17:51`,
  });
  const view = toWeatherView({
    currentTime: '2026-12-16T17:15',
    current: { temperature: 9.4, feelsLike: 7.6, weatherCode: 0, isDay: true },
    hourly: Array.from({ length: 24 }, (_, i) => ({
      time: `2026-12-16T${String((17 + i) % 24).padStart(2, '0')}:00`,
      temperature: 9,
      weatherCode: 61,
      precipitationProbability: 40,
    })),
    daily: Array.from({ length: 10 }, (_, i) => day(i)),
  } as unknown as WeatherData);

  assert.deepEqual([view.temperature, view.feelsLike, view.sunrise, view.sunset], [9, 8, '08:31', '17:51']);
  assert.equal(view.hours.length, 12);
  assert.equal(view.days.length, 7);
  assert.deepEqual([view.hours[0]!.isDay, view.hours[1]!.isDay, view.hours[0]!.icon], [true, false, 'rain']);
});

test('la temperatura de casa es la media de lo que contesta', () => {
  assert.equal(indoorSummary([]), null);
  assert.deepEqual(
    indoorSummary([
      { name: 'Salón', temperature: 21.45 },
      { name: 'Sin lectura', temperature: null },
      { name: 'Dormitorio', temperature: 20 },
    ]),
    { average: 20.8, rooms: [{ name: 'Salón', temperature: 21.5 }, { name: 'Dormitorio', temperature: 20 }] },
  );
  assert.throws(() => indoorSummary([{ name: 'Salón', temperature: null }]), /readings/);
});
