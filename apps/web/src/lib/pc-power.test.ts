import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { callPcPower } from './pc-power.ts';

let seq = 0;
const socketName = () => {
  const name = `pc-power-${process.pid}-${seq++}`;
  // Windows no tiene sockets Unix en Node: usa una tubería con nombre.
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(tmpdir(), name);
};

async function listen(t: TestContext, handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  const socket = socketName();
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return socket;
}

test('without a socket the service is reported as not configured', async () => {
  assert.deepEqual(await callPcPower(undefined, 'status'), { ok: false, code: 'not_configured', http: 503 });
});

test('status is a GET and actions are POSTs', async (t) => {
  const calls: string[] = [];
  const status = { online: true, pending: null, failed: null };
  const socket = await listen(t, (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    res.end(JSON.stringify(status));
  });
  assert.deepEqual(await callPcPower(socket, 'status'), { ok: true, status });
  await callPcPower(socket, 'suspend');
  assert.deepEqual(calls, ['GET /status', 'POST /suspend']);
});

test('a refused action keeps its code and status', async (t) => {
  const socket = await listen(t, (_req, res) => {
    res.statusCode = 409;
    res.end('{"error":"busy"}');
  });
  assert.deepEqual(await callPcPower(socket, 'wake'), { ok: false, code: 'busy', http: 409 });
});

test('no service, a hang and a broken answer are all "unavailable", never "off"', async (t) => {
  const expected = { ok: false, code: 'unavailable', http: 503 };
  assert.deepEqual(await callPcPower(socketName(), 'status'), expected);
  const hang = await listen(t, () => {});
  assert.deepEqual(await callPcPower(hang, 'status', 50), expected);
  const broken = await listen(t, (_req, res) => res.end('<html>'));
  assert.deepEqual(await callPcPower(broken, 'status'), expected);
});
