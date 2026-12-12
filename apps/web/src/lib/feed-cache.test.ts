import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFeedCache } from './feed-cache.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('lo viejo sobrevive a un refresco fallido', async () => {
  let clock = 1_000_000;
  const cache = createFeedCache<string>(() => clock);
  let calls = 0;
  const settled: (string | null)[] = [];
  let fail = false;
  const options = {
    ttlMs: 1000,
    coldWaitMs: 50,
    load: async () => {
      calls++;
      if (fail) throw new Error('caido');
      return `v${calls}`;
    },
    onSettled: (error: unknown) => settled.push(error ? 'error' : null),
  };
  assert.equal(await cache.get('a', options), 'v1');
  assert.equal(await cache.get('a', options), 'v1');
  assert.equal(calls, 1);

  clock += 2000;
  fail = true;
  assert.equal(await cache.get('a', options), 'v1');
  await tick();
  assert.deepEqual(settled, [null, 'error']);
  // Recién fallado: no se reintenta en cada lectura.
  assert.equal(await cache.get('a', options), 'v1');
  assert.equal(calls, 2);

  clock += 61_000;
  fail = false;
  assert.equal(await cache.get('a', options), 'v1'); // lo viejo, mientras refresca
  await tick();
  assert.equal(await cache.get('a', options), 'v3');
});

test('en frío espera como mucho el tope y no lanza descargas repetidas', async () => {
  const cache = createFeedCache<string>();
  let calls = 0;
  let release: (value: string) => void = () => {};
  const options = {
    ttlMs: 1000,
    coldWaitMs: 20,
    load: () => {
      calls++;
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    },
  };
  assert.deepEqual(await Promise.all([cache.get('a', options), cache.get('a', options)]), [null, null]);
  assert.equal(calls, 1);
  release('listo');
  await tick();
  assert.equal(await cache.get('a', options), 'listo');
  cache.forget('a');
  const pending = cache.get('a', options);
  release('otra');
  assert.equal(await pending, 'otra');
});
