import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import http from 'node:http';
import { afterEach, mock, test } from 'node:test';
import {
  cameraHttpBase,
  keepGenericMotion,
  parseDetectionConfig,
  parseDetectionPatch,
  readDetection,
  writeDetection,
} from './camera-detection.ts';

const CONF = {
  MOTION_DETECTION: 'no',
  SENSITIVITY: 'medium',
  AI_HUMAN_DETECTION: 'yes',
  AI_VEHICLE_DETECTION: 'no',
  AI_ANIMAL_DETECTION: 'yes',
  SOUND_DETECTION: 'yes',
  SOUND_SENSITIVITY: '50',
  HOMEVER: '12.0.0.0_000000000000',
};
const BASE = 'http://192.168.1.x';

let server: Server | null = null;
afterEach(() => {
  mock.restoreAll();
  server?.close();
  server?.closeAllConnections();
  server = null;
});

/** La lista de permitidas exige una IP de la LAN: se desvía el socket a un servidor local. */
async function fakeCamera(
  handle: (req: IncomingMessage, body: string) => { status?: number; json?: unknown },
) {
  const calls: { method: string; url: string; body: string }[] = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method!, url: req.url!, body });
      const r = handle(req, body);
      res.writeHead(r.status ?? 200, { Connection: 'close' });
      res.end(r.json === undefined ? 'x' : JSON.stringify(r.json));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const real = http.request;
  mock.method(http, 'request', ((url: string, options: http.RequestOptions, cb: never) =>
    real(url.replace(BASE, `http://127.0.0.1:${port}`), options, cb)) as typeof http.request);
  return calls;
}

function yiHack(conf: Record<string, string>, { keeps = true } = {}) {
  return (req: IncomingMessage, body: string) => {
    if (req.url!.includes('get_configs')) return { json: { ...conf, NULL: 'NULL' } };
    if (req.url!.includes('set_configs') && keeps) Object.assign(conf, JSON.parse(body));
    return { json: { error: 'false' } };
  };
}

test('lee los niveles y el modo de la cámara', () => {
  assert.deepEqual(parseDetectionConfig(CONF), {
    soundEnabled: true,
    soundThreshold: 50,
    motionSensitivity: 'medium',
    modes: ['human', 'animal'],
  });
  assert.deepEqual(parseDetectionConfig({ ...CONF, MOTION_DETECTION: 'yes' })?.modes, ['motion']);
  // Fuera de los firmwares 11 y 12 el movimiento genérico no se puede apagar.
  assert.deepEqual(parseDetectionConfig({ ...CONF, HOMEVER: '8.2.0' })?.modes, ['motion']);
  assert.equal(parseDetectionConfig({ ...CONF, SOUND_SENSITIVITY: '55' })?.soundThreshold, null);
  assert.equal(parseDetectionConfig({ motion: 1 }), null);
});

test('solo acepta valores del firmware', () => {
  assert.deepEqual(parseDetectionPatch({ soundThreshold: 70, soundEnabled: false }), {
    soundThreshold: 70,
    soundEnabled: false,
  });
  for (const bad of [
    null, [], {}, { soundThreshold: 55 }, { soundThreshold: '70' }, { motionSensitivity: 'max' },
    { motionSensitivity: 'low&switch_on=no' }, { soundEnabled: 'yes' }, { soundThreshold: 70, led: true },
  ]) {
    assert.equal(parseDetectionPatch(bad), null, JSON.stringify(bad));
  }
});

test('la raíz HTTP conserva las credenciales y descarta el puerto RTSP', () => {
  assert.equal(cameraHttpBase('rtsp://192.168.1.x:554/ch0_0.h264'), BASE);
  const rtsp = new URL('rtsp://192.168.1.x/ch0');
  rtsp.username = 'u';
  rtsp.password = 'p@';
  const base = new URL(cameraHttpBase(rtsp.href)!);
  assert.deepEqual([base.protocol, base.username, base.password, base.host], ['http:', 'u', 'p%40', '192.168.1.x']);
  assert.equal(cameraHttpBase('http://192.168.1.x:8080/shot.jpg'), 'http://192.168.1.x:8080');
  assert.equal(cameraHttpBase('nada'), null);
});

test('aplica, guarda y relee solo lo cambiado', async () => {
  const calls = await fakeCamera(yiHack({ ...CONF }));
  const res = await writeDetection(BASE, { soundThreshold: 70 });
  assert.equal(res.ok && res.settings.soundThreshold, 70);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
    'GET /cgi-bin/get_configs.sh?conf=camera',
    'GET /cgi-bin/camera_settings.sh?sound_sensitivity=70',
    'POST /cgi-bin/set_configs.sh?conf=camera',
    'GET /cgi-bin/get_configs.sh?conf=camera',
  ]);
  assert.equal(calls[2]!.body, '{"SOUND_SENSITIVITY":"70"}\n');
});

test('si la cámara no se queda con el valor, no se da por bueno', async () => {
  await fakeCamera(yiHack({ ...CONF }, { keeps: false }));
  assert.deepEqual(await writeDetection(BASE, { motionSensitivity: 'high' }), {
    ok: false,
    error: 'rejected',
  });
});

test('si rechaza aplicar, no se escribe en su configuración', async () => {
  const calls = await fakeCamera((req) =>
    req.url!.includes('get_configs') ? { json: CONF } : { json: { error: 'true' } },
  );
  assert.deepEqual(await writeDetection(BASE, { soundEnabled: false }), { ok: false, error: 'rejected' });
  assert.equal(calls.length, 2);
});

test('distingue una cámara apagada de una que no es yi-hack', async () => {
  await fakeCamera(() => ({ status: 404 }));
  assert.deepEqual(await readDetection(BASE), { ok: false, error: 'unsupported' });
  server!.close();
  server!.closeAllConnections();
  assert.deepEqual(await readDetection(BASE), { ok: false, error: 'unreachable' });
});

/** Cámara que guarda lo que se le escribe, salvo que `stubborn`. */
function motionCamera(conf: Record<string, string>, stubborn = false) {
  const state = { ...conf };
  return fakeCamera((req, body) => {
    if (req.url!.includes('get_configs')) return { json: state };
    if (req.url!.includes('set_configs') && !stubborn) Object.assign(state, JSON.parse(body));
    return { json: { error: 'false' } };
  });
}

test('keepGenericMotion takes a camera out of its own person/animal mode', async () => {
  const calls = await motionCamera(CONF);
  assert.equal(await keepGenericMotion(BASE), 'restored');
  assert.ok(calls.some((c) => c.url.includes('camera_settings.sh?motion_detection=yes')));
  const stored = JSON.parse(calls.find((c) => c.method === 'POST')!.body);
  assert.deepEqual([stored.MOTION_DETECTION, stored.AI_HUMAN_DETECTION, stored.AI_ANIMAL_DETECTION], ['yes', 'no', 'no']);
  assert.equal(await keepGenericMotion(BASE), 'ok');
});

test('keepGenericMotion rewrites nothing on a camera that already records any movement', async () => {
  const calls = await motionCamera({ ...CONF, MOTION_DETECTION: 'yes' });
  assert.equal(await keepGenericMotion(BASE), 'ok');
  assert.equal(calls.some((c) => c.method === 'POST'), false);
});

test('keepGenericMotion says when the camera does not obey, answer or run yi-hack', async () => {
  await motionCamera(CONF, true);
  assert.equal(await keepGenericMotion(BASE), 'rejected');
  server!.closeAllConnections();
  server!.close();
  assert.equal(await keepGenericMotion(BASE), 'unreachable');
  mock.restoreAll();
  await fakeCamera(() => ({ json: { hello: 'world' } }));
  assert.equal(await keepGenericMotion(BASE), 'unsupported');
});
