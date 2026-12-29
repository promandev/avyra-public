import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideCameraAlert, type PastDetection } from './camera-alert-policy.ts';

const T0 = Date.parse('2026-12-28T20:30:00Z');
const at = (min: number) => new Date(T0 + min * 60_000);
const past = (...list: [string, number, boolean?][]): PastDetection[] =>
  list.map(([type, min, hasPet]) => ({ type, occurredAt: at(min), hasPet }));

test('a cat walking around: one alert, and only for those who asked for pets', () => {
  const first = decideCameraAlert('animal', [], at(0));
  assert.deepEqual([first.notify, first.audience], [true, 'pets']);
  assert.equal(decideCameraAlert('animal', past(['animal', 0]), at(2)).notify, false);
  assert.equal(decideCameraAlert('animal', past(['animal', 0], ['animal', 2]), at(4)).notify, false);
});

test('a person after a cat alerts everyone once', () => {
  const first = decideCameraAlert('human', past(['animal', 0]), at(1));
  assert.deepEqual([first.notify, first.audience], [true, 'all']);
  assert.equal(decideCameraAlert('human', past(['animal', 0], ['human', 1]), at(2)).notify, false);
  assert.equal(decideCameraAlert('motion', past(['animal', 0], ['human', 1]), at(2)).notify, false);
});

test('movement nobody can identify alerts only when it is alone in its episode', () => {
  assert.equal(decideCameraAlert('motion', [], at(0)).notify, true);
  for (const type of ['human', 'animal', 'sound', 'motion']) {
    assert.equal(decideCameraAlert('motion', past([type, 0]), at(1)).notify, false, type);
  }
});

test('camera without recognition: one alert per episode', () => {
  const list = past(['motion', 0], ['motion', 1], ['motion', 2]);
  assert.equal(decideCameraAlert('motion', list.slice(0, 1), at(1)).notify, false);
  assert.equal(decideCameraAlert('motion', list, at(12)).notify, true);
});

test('a cat meowing is silent, unless a person is there too', () => {
  assert.equal(decideCameraAlert('sound', past(['animal', 0]), at(0.3)).notify, false);
  assert.equal(decideCameraAlert('sound', past(['animal', 0], ['human', 0.1]), at(0.3)).notify, true);
  assert.equal(decideCameraAlert('sound', past(['human', 0, true]), at(0.3)).notify, true);
  assert.equal(decideCameraAlert('sound', [], at(0)).notify, true);
});

test('the pet that came with a person belongs to the episode', () => {
  assert.equal(decideCameraAlert('animal', past(['human', 0, true]), at(1)).notify, false);
  assert.equal(decideCameraAlert('animal', past(['human', 0]), at(1)).audience, 'pets');
});

test('daylight changing is silent and does not hide what comes next', () => {
  assert.equal(decideCameraAlert('motion', [], at(0), 'light').notify, false);
  assert.equal(decideCameraAlert('motion', past(['light', 0]), at(1), 'dimming').notify, false);
  assert.equal(decideCameraAlert('motion', past(['light', 0]), at(1)).notify, true);
  assert.equal(decideCameraAlert('human', past(['light', 0]), at(1), 'light').notify, true);
  assert.equal(decideCameraAlert('motion', [], at(0), 'dimming').notify, true);
});

test('a clip where nothing moves is silent and does not hide what comes next', () => {
  assert.equal(decideCameraAlert('motion', [], at(0), 'still').notify, false);
  assert.equal(decideCameraAlert('motion', past(['still', 0]), at(1)).notify, true);
  assert.equal(decideCameraAlert('human', past(['still', 0]), at(1)).notify, true);
});

test('later detections do not count', () => {
  assert.equal(decideCameraAlert('human', past(['human', 5]), at(1)).notify, true);
});
