import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKioskToken, hashKioskToken, isPlausibleKioskToken } from './kiosk-token.ts';

test('el secreto tiene 256 bits en base64url (43 caracteres)', () => {
  const t = generateKioskToken();
  assert.equal(t.length, 43);
  assert.match(t, /^[A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(t, 'base64url').length, 32);
});

test('dos secretos nunca coinciden', () => {
  const set = new Set(Array.from({ length: 200 }, generateKioskToken));
  assert.equal(set.size, 200);
});

test('el hash es SHA-256 en hexadecimal, estable y distinto del secreto', () => {
  const t = generateKioskToken();
  const h = hashKioskToken(t);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(hashKioskToken(t), h);
  assert.notEqual(h, t);
  assert.notEqual(hashKioskToken(generateKioskToken()), h);
  // vector conocido
  assert.equal(hashKioskToken('abc'), 'ba7816bf8f01cfea414140de5dae2223' + 'b00361a396177a9cb410ff61f20015ad');
});

test('plausibilidad: sólo 43 caracteres base64url', () => {
  assert.equal(isPlausibleKioskToken(generateKioskToken()), true);
  for (const bad of ['', 'favicon.ico', 'a'.repeat(42), 'a'.repeat(44), 'a'.repeat(42) + '=', 'a'.repeat(42) + '/', undefined, null, 42]) {
    assert.equal(isPlausibleKioskToken(bad), false, String(bad));
  }
});
