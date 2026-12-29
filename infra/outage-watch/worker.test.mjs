// node --test infra/outage-watch/worker.test.mjs
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import worker, { parseAlerts, Watch } from './worker.mjs';

const MIN = 60_000;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const alertFor = (n) => ({ url: `https://push.example/${n}`, headers: { TTL: '60' }, body: btoa(`sealed ${n}`) });

function home({ enabled = '1', alerts = [alertFor(1), alertFor(2)] } = {}) {
  const data = new Map([['alerts', alerts]]);
  const h = { up: true, page: null, pushStatus: () => 201, returnStatus: 200, pushes: [], returns: [], minute: 0 };
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      for (const [k, v] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) data.set(k, structuredClone(v));
    },
    delete: async (key) => data.delete(key),
  };
  const env = { APP_URL: 'https://avyra.example', SECRET: 's3cret', ENABLED: enabled };
  const watch = new Watch({ storage }, env);
  env.WATCH = { idFromName: (n) => n, get: () => ({ fetch: (url, init) => watch.fetch(new Request(url, init)) }) };
  globalThis.fetch = async (url, init) => {
    if (url.startsWith('https://push.example/')) {
      h.pushes.push([h.minute, url.slice(-1), new TextDecoder().decode(init.body)]);
      return new Response(null, { status: h.pushStatus(url) });
    }
    if (h.page) return new Response(h.page.body, { status: h.page.status });
    if (!h.up) throw new TypeError('network');
    if (url.endsWith('/api/outage')) {
      h.returns.push({ ...JSON.parse(init.body), auth: init.headers.authorization });
      return new Response(null, { status: h.returnStatus });
    }
    return Response.json({ ok: true });
  };
  h.run = async (minutes) => { for (let i = 0; i < minutes; i++, h.minute++) await watch.tick(h.minute * MIN); };
  return { h, env, data };
}

test('a restart of a few minutes says nothing', async () => {
  const { h, data } = home();
  await h.run(2);
  h.up = false;
  await h.run(5);
  h.up = true;
  await h.run(2);
  assert.deepEqual([h.pushes, h.returns, data.has('outage')], [[], [], false]);
});

test('a long outage: one push per device at five minutes and one return notice', async () => {
  const { h, data } = home();
  await h.run(1);
  h.up = false;
  await h.run(600);
  assert.deepEqual(h.pushes, [[6, '1', 'sealed 1'], [6, '2', 'sealed 2']]);
  h.up = true;
  await h.run(3);
  assert.deepEqual(h.returns, [{ from: MIN, to: 601 * MIN, now: 601 * MIN, auth: 'Bearer s3cret' }]);
  assert.equal(data.has('outage'), false);
});

test("the tunnel's own error page counts as no answer, even with a 200", async () => {
  for (const page of [{ status: 530, body: 'error 1033' }, { status: 200, body: '<html>' }]) {
    const { h } = home();
    h.page = page;
    await h.run(7);
    assert.equal(h.pushes.length, 2);
  }
});

test('a push refused for a while is repeated, only for that device; a dead one is not', async () => {
  const { h } = home({ alerts: [1, 2, 3].map(alertFor) });
  h.up = false;
  h.pushStatus = (url) => (url.endsWith('2') ? (h.minute < 8 ? 503 : 201) : url.endsWith('3') ? 410 : 201);
  await h.run(20);
  assert.deepEqual(h.pushes.map(([, n]) => n).join(''), '123' + '222');
});

test('the return notice is repeated until accepted, with the same end', async () => {
  const { h } = home();
  h.up = false;
  await h.run(10);
  h.up = true;
  h.returnStatus = 500;
  await h.run(3);
  h.returnStatus = 200;
  await h.run(3);
  assert.equal(h.returns.length, 4);
  assert.deepEqual(new Set(h.returns.map((r) => r.to)), new Set([10 * MIN]));
});

test('down again before the return was told: the same outage, no second push', async () => {
  const { h } = home();
  h.up = false;
  await h.run(10);
  h.up = true;
  h.returnStatus = 500;
  await h.run(1);
  h.up = false;
  await h.run(10);
  h.up = true;
  h.returnStatus = 200;
  await h.run(1);
  assert.equal(h.pushes.length, 2);
  assert.equal(h.returns.at(-1).to, 21 * MIN);
});

test('with alerts off it only looks', async () => {
  const { h, env } = home({ enabled: '0' });
  h.up = false;
  await h.run(20);
  const res = await worker.fetch(new Request('https://w/status', { headers: { authorization: 'Bearer s3cret' } }), env);
  const status = await res.json();
  assert.deepEqual([status.enabled, status.outage, status.alerts], [false, { since: 0, alerted: false }, 2]);
  h.up = true;
  await h.run(2);
  assert.deepEqual([h.pushes, h.returns], [[], []]);
});

test('renewing replaces the whole set, and only with the secret', async () => {
  const { env, data } = home();
  const put = (auth, body) =>
    worker.fetch(new Request('https://w/alerts', { method: 'PUT', headers: { authorization: auth }, body }), env);
  const body = JSON.stringify({ alerts: [alertFor(9)] });
  assert.equal((await put('Bearer other', body)).status, 401);
  assert.equal(data.get('alerts').length, 2);
  assert.equal((await put('Bearer s3cret', body)).status, 200);
  assert.deepEqual(data.get('alerts'), [alertFor(9)]);
  assert.equal((await put('Bearer s3cret', 'x'.repeat(70_000))).status, 413);
  assert.equal((await put('Bearer s3cret', '{"alerts":[{}]}')).status, 400);
  assert.deepEqual(data.get('alerts'), [alertFor(9)]);
});

test('nobody can run a check from outside, and an empty secret opens nothing', async () => {
  const { env } = home();
  const get = (path, auth) => worker.fetch(new Request(`https://w${path}`, { headers: { authorization: auth } }), env);
  assert.equal((await get('/tick', 'Bearer s3cret')).status, 404);
  assert.equal((await worker.fetch(new Request('https://w/status', { headers: { authorization: 'Bearer ' } }), { ...env, SECRET: '' })).status, 401);
});

test('only https addresses are accepted', () => {
  assert.equal(parseAlerts(JSON.stringify({ alerts: [{ ...alertFor(1), url: 'http://192.0.2.1/' }] })), null);
  assert.equal(parseAlerts('nope'), null);
  assert.deepEqual(parseAlerts('{"alerts":[]}'), []);
});

test('with alerts off, past outages are kept and nothing is sent', async () => {
  const { h, env, data } = home({ enabled: '0' });
  h.up = false;
  await h.run(8);
  h.up = true;
  await h.run(1);
  assert.deepEqual([h.pushes, h.returns, data.get('past')], [[], [], [{ from: 0, to: 8 * MIN }]]);
  const res = await worker.fetch(new Request('https://w/status', { headers: { authorization: 'Bearer s3cret' } }), env);
  assert.deepEqual((await res.json()).past, [{ from: 0, to: 8 * MIN }]);
});
