import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortNotes, validateNote } from './family-notes-logic.ts';

test('nota válida: recorta espacios y acepta un color de la paleta', () => {
  assert.deepEqual(validateNote('  Comprar pan  ', 'green'), { ok: true, body: 'Comprar pan', color: 'green' });
});

test('280 caracteres sí, 281 no, vacía no', () => {
  assert.equal(validateNote('a'.repeat(280)).ok, true);
  assert.deepEqual(validateNote('a'.repeat(300)), { ok: false, error: 'too_long' });
  assert.deepEqual(validateNote('   '), { ok: false, error: 'empty' });
  assert.deepEqual(validateNote(null), { ok: false, error: 'empty' });
});

test('los emojis cuentan como un carácter', () => {
  assert.equal(validateNote('👨‍👩‍👧'.repeat(1)).ok, true);
  assert.equal(validateNote('😀'.repeat(280)).ok, true);
  assert.equal(validateNote('😀'.repeat(281)).ok, false);
});

test('color fuera de la paleta se rechaza', () => {
  assert.deepEqual(validateNote('hola', 'purple'), { ok: false, error: 'invalid_color' });
});

test('orden: fijadas primero, luego la más nueva', () => {
  const n = (id: string, pinned: boolean, min: number) => ({ id, pinned, createdAt: new Date(Date.UTC(2026, 11, 12, 10, min)) });
  const sorted = sortNotes([n('viejaSuelta', false, 1), n('nuevaSuelta', false, 9), n('fijadaVieja', true, 0), n('fijadaNueva', true, 5)]);
  assert.deepEqual(sorted.map((x) => x.id), ['fijadaNueva', 'fijadaVieja', 'nuevaSuelta', 'viejaSuelta']);
});
