import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialsFor } from './initials.ts';

test('two words give two initials', () => {
  assert.equal(initialsFor('Ana García', 'x@example.com'), 'AG');
  assert.equal(initialsFor('  ana   maría  lópez ', null), 'AM');
});

test('one word gives one initial', () => {
  assert.equal(initialsFor('Ana', 'x@example.com'), 'A');
});

test('without a name the email local part is used', () => {
  assert.equal(initialsFor('', 'ana.garcia@example.com'), 'AG');
  assert.equal(initialsFor(null, 'ana@example.com'), 'A');
  assert.equal(initialsFor(undefined, 'ana_maria+avyra@example.com'), 'AM');
});

test('accented letters and emoji count as one character', () => {
  assert.equal(initialsFor('Ángela Íñiguez', null), 'ÁÍ');
  assert.equal(initialsFor('ñandú', null), 'Ñ');
  assert.equal(initialsFor('👩‍👩‍👧 Casa', null), '👩‍👩‍👧C');
});

test('nothing at all falls back to a question mark', () => {
  assert.equal(initialsFor('', ''), '?');
  assert.equal(initialsFor(null, null), '?');
});
