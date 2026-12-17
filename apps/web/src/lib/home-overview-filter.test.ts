import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterOverview } from './home-overview-filter.ts';
import type { HouseOverview } from './home-pulse-types.ts';
import { HOUSEHOLD_SECTIONS, type HouseholdSection } from './household-sections.ts';

const overview: HouseOverview = {
  lights: [{ id: 'l1', name: 'Salón', on: true, controllable: true, available: true }],
  climate: [
    { id: 't1', name: 'Termostato', kind: 'heat', power: true, running: true, current: 20, target: 21 },
    { id: 'a1', name: 'Aire', kind: 'cool', power: false, running: false, current: 23, target: null },
  ],
  cameras: [{ id: 'c1', name: 'Entrada', enabled: true, lastEventAt: null, lastEventType: null }],
  vacuums: [{ id: 'v1', name: 'Robot', state: 'docked', battery: 80 }],
  indoorTemperature: 21.5,
};

const all = new Set<HouseholdSection>(HOUSEHOLD_SECTIONS);
const without = (...denied: HouseholdSection[]) =>
  new Set<HouseholdSection>(HOUSEHOLD_SECTIONS.filter((s) => !denied.includes(s)));

test('with every section allowed the overview is unchanged', () => {
  assert.deepEqual(filterOverview(overview, all), overview);
});

test('denied lights, cameras and vacuum empty their groups', () => {
  const out = filterOverview(overview, without('lights', 'cameras', 'vacuum'));
  assert.deepEqual(out.lights, []);
  assert.deepEqual(out.cameras, []);
  assert.deepEqual(out.vacuums, []);
  assert.equal(out.climate.length, 2);
  assert.equal(out.indoorTemperature, 21.5);
});

test('denied heating keeps the AC and recomputes the indoor temperature from it', () => {
  const out = filterOverview(overview, without('heating'));
  assert.deepEqual(out.climate.map((c) => c.id), ['a1']);
  assert.equal(out.indoorTemperature, 23);
});

test('denied heating and AC drop the climate group and the indoor temperature', () => {
  const out = filterOverview(overview, without('heating', 'ac'));
  assert.deepEqual(out.climate, []);
  assert.equal(out.indoorTemperature, null);
});

test('Family, Printer and Shopping do not touch the overview', () => {
  assert.deepEqual(filterOverview(overview, without('family', 'printer', 'shopping')), overview);
});
