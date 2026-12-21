import assert from 'node:assert/strict';
import { test } from 'node:test';

import { minerHeaders } from './twitch-miner-headers.ts';

test('toda orden lleva la marca que exige el minero, tenga cuerpo o no', () => {
  assert.deepEqual(minerHeaders('POST', undefined), { 'x-tdm-request': '1' });
  assert.deepEqual(minerHeaders('POST', { channel_id: 1 }), {
    'x-tdm-request': '1',
    'content-type': 'application/json',
  });
});

test('una consulta no añade cabeceras', () => {
  assert.deepEqual(minerHeaders('GET', undefined), {});
});
