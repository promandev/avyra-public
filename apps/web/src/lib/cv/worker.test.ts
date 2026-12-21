import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createWorkerClient, createWorkerLock } from './worker.ts';

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (url: URL | string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fn, calls };
}

const req = { system: 's', prompt: 'p', schema: { type: 'object' } };

test('without a URL the worker is reported as not configured', async () => {
  const res = await createWorkerClient(undefined).claude(req);
  assert.deepEqual(res, { ok: false, code: 'not_configured', message: 'CV_WORKER_URL is not set' });
});

test('a structured answer is returned as is', async () => {
  const { fn, calls } = fakeFetch(200, { ok: true, output: { a: 1 }, models: ['claude-opus-5-5'] });
  const res = await createWorkerClient('http://cv-worker:8091', { fetch: fn }).claude(req);
  assert.deepEqual(res, { ok: true, output: { a: 1 }, models: ['claude-opus-5-5'] });
  assert.equal(calls[0]?.url, 'http://cv-worker:8091/claude');
  assert.equal(calls[0]?.init?.method, 'POST');
});

test('worker error codes are kept and unknown ones become failed', async () => {
  const usage = fakeFetch(502, { ok: false, code: 'usage_limit', message: 'limit' });
  assert.equal((await createWorkerClient('http://w', { fetch: usage.fn }).claude(req) as { code: string }).code, 'usage_limit');
  const odd = fakeFetch(400, { ok: false, code: 'bad_request', message: 'nope' });
  assert.equal((await createWorkerClient('http://w', { fetch: odd.fn }).claude(req) as { code: string }).code, 'failed');
});

test('409 means busy', async () => {
  const { fn } = fakeFetch(409, { ok: false, code: 'busy' });
  assert.equal((await createWorkerClient('http://w', { fetch: fn }).compile({ kind: 'cv', body: 'x' }) as { code: string }).code, 'busy');
});

test('a compile returns the PDF bytes and the LaTeX log on errors', async () => {
  const ok = fakeFetch(200, { ok: true, tex: '\\doc', pdf: Buffer.from('%PDF-1.7').toString('base64') });
  const res = await createWorkerClient('http://w', { fetch: ok.fn }).compile({ kind: 'cv', body: 'x' });
  assert.ok(res.ok);
  assert.equal(res.pdf.toString(), '%PDF-1.7');
  const bad = fakeFetch(422, { ok: false, code: 'compile_error', message: 'failed', log: '! Oops' });
  const err = await createWorkerClient('http://w', { fetch: bad.fn }).compile({ kind: 'cv', body: 'x' });
  assert.deepEqual(err, { ok: false, code: 'compile_error', message: 'failed', log: '! Oops' });
});

test('network errors and time limits have their own codes', async () => {
  const refused = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  assert.equal((await createWorkerClient('http://w', { fetch: refused }).claude(req) as { code: string }).code, 'unreachable');
  const slow = ((_url: URL | string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    })) as typeof fetch;
  const res = await createWorkerClient('http://w', { fetch: slow, claudeTimeoutMs: 20 }).claude(req);
  assert.equal((res as { code: string }).code, 'timeout');
});

test('the lock runs one task at a time and tryRun does not wait', async () => {
  const lock = createWorkerLock();
  const order: string[] = [];
  let release!: () => void;
  const first = lock.run(async () => {
    order.push('first:start');
    await new Promise<void>((r) => (release = r));
    order.push('first:end');
  });
  const second = lock.run(async () => {
    order.push('second');
  });
  assert.equal(lock.busy, true);
  assert.deepEqual(await lock.tryRun(async () => 'x'), { ok: false });
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first:start', 'first:end', 'second']);
  assert.equal(lock.busy, false);
  assert.deepEqual(await lock.tryRun(async () => 'x'), { ok: true, value: 'x' });
});
