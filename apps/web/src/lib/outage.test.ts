import assert from 'node:assert/strict';
import { test } from 'node:test';
import webPush from 'web-push';
import { DOWN_ALERT, formatOutage, likelyCause, outageRecipients, parseOutage, returnAlert } from './outage.ts';

const T0 = Date.parse('2027-01-02T03:00:00Z');
const MIN = 60_000;
const outage = (minutes: number, told = 0) => ({
  from: new Date(T0),
  to: new Date(T0 + minutes * MIN),
  now: new Date(T0 + (minutes + told) * MIN),
});

test('the cause comes from what restarted during the outage', () => {
  const week = 7 * 24 * 3600;
  assert.equal(likelyCause(outage(40), 120, 90), 'power');
  assert.equal(likelyCause(outage(40), week, 90), 'app');
  assert.equal(likelyCause(outage(40), week, week), 'internet');
  // La Raspberry ya llevaba media hora encendida cuando el router volvió.
  assert.equal(likelyCause(outage(40), 30 * 60, 29 * 60), 'power');
  // El aviso de vuelta se repitió diez minutos.
  assert.equal(likelyCause(outage(20, 10), 25 * 60, 25 * 60), 'power');
  // Un reinicio de la víspera no tiene que ver.
  assert.equal(likelyCause(outage(20), 3 * 3600, 3 * 3600), 'internet');
});

test('durations read well', () => {
  assert.deepEqual([6, 60, 95, 24 * 60, 50 * 60].map((m) => formatOutage(outage(m))), ['6 min', '1 h', '1 h 35 min', '1 d', '2 d 2 h']);
  assert.match(returnAlert(outage(40), 'power').body, /durante 40 min\. Probablemente se fue la luz\./);
});

test('only administrators with alerts on, once each', () => {
  assert.deepEqual(
    outageRecipients([
      { userId: 'a', role: 'owner', pushEnabled: true },
      { userId: 'a', role: 'admin', pushEnabled: true },
      { userId: 'b', role: 'viewer', pushEnabled: true },
      { userId: 'c', role: 'admin', pushEnabled: false },
      { userId: 'd', role: 'admin', pushEnabled: true },
    ]),
    ['a', 'd'],
  );
});

test('an outage that makes no sense is refused', () => {
  assert.deepEqual(parseOutage({ from: T0, to: T0 + MIN, now: T0 + MIN }), outage(1));
  for (const bad of [null, {}, { from: T0, to: T0 }, { from: T0, to: T0 - 1, now: T0 }, { from: 'x', to: T0, now: T0 }, { from: T0, to: T0, now: 1e300 }]) {
    assert.equal(parseOutage(bad), null);
  }
});

test('a sealed alert carries a signature that outlasts the next renewals and no keys', () => {
  const vapid = webPush.generateVAPIDKeys();
  webPush.setVapidDetails('mailto:test@example.com', vapid.publicKey, vapid.privateKey);
  const phone = webPush.generateVAPIDKeys();
  const auth = Buffer.alloc(16, 7).toString('base64url');
  const request = webPush.generateRequestDetails(
    { endpoint: 'https://push.example/abc', keys: { p256dh: phone.publicKey, auth } },
    JSON.stringify(DOWN_ALERT),
    { TTL: 60 },
  );
  const sealed = JSON.stringify([request.headers, Buffer.from(request.body!).toString('base64')]);
  const token = /t=([^,]+)/.exec(String(request.headers.Authorization))![1]!;
  const { exp } = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as { exp: number };
  assert.ok(exp - Date.now() / 1000 > 11 * 3600);
  for (const secret of [vapid.privateKey, phone.privateKey, auth, 'no responde']) assert.equal(sealed.includes(secret), false);
});
