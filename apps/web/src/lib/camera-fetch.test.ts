import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  CAMERA_URL_BLOCKED,
  cameraFetch,
  cameraFetchJsonResult,
  cameraProxyStream,
} from './camera-fetch.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(response: () => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return response();
  }) as typeof fetch;
  return calls;
}

test('una URL no permitida no llega a conectar', async () => {
  const calls = stubFetch(() => new Response('nunca'));
  for (const url of ['http://go2rtc:1984/api/streams', 'http://127.0.0.1:3000/', 'http://172.16.0.0/']) {
    assert.deepEqual(await cameraFetchJsonResult(url, 50), { ok: false, error: CAMERA_URL_BLOCKED });
    assert.deepEqual(await cameraFetchJsonResult(url, 50, { a: 1 }), { ok: false, error: CAMERA_URL_BLOCKED });
    assert.equal((await cameraProxyStream(url, { timeoutMs: 50 })).status, 403);
    assert.equal((await cameraFetch(url)).status, 403);
  }
  assert.equal(calls.length, 0);
});

test('cameraFetch no sigue redirecciones de la cámara', async () => {
  const calls = stubFetch(
    () => new Response(null, { status: 302, headers: { Location: 'http://go2rtc:1984/api/streams' } }),
  );
  const res = await cameraFetch('http://192.168.1.x:8080/sensors.json', { headers: { A: 'b' } });
  assert.equal(res.status, 502);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.init?.redirect, 'manual');
  assert.deepEqual(calls[0]?.init?.headers, { A: 'b' });
});

test('cameraFetch devuelve la respuesta de una cámara permitida', async () => {
  stubFetch(() => new Response('{"ok":1}', { status: 200 }));
  const res = await cameraFetch('http://192.168.1.x:8080/sensors.json');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"ok":1}');
});
