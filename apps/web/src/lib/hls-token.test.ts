import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HLS_TOKEN_GRID_MS, hlsExpiry, hlsUrls, verifyHlsToken } from './hls-token.ts';

const SECRET = 'secreto-de-prueba';
const CAM = 'cam-1';

function sig(url: string): { exp: string | null; tk: string | null } {
  const u = new URL(url, 'http://x');
  return { exp: u.searchParams.get('exp'), tk: u.searchParams.get('tk') };
}

test('las URLs no cambian entre relecturas dentro de la misma franja de la rejilla', () => {
  const start = Math.ceil(Date.now() / HLS_TOKEN_GRID_MS) * HLS_TOKEN_GRID_MS + 1_000;
  const a = hlsUrls(SECRET, CAM, start);
  const b = hlsUrls(SECRET, CAM, start + 60_000);
  assert.equal(a.playlist, b.playlist);
  assert.equal(a.init(1), b.init(1));
  assert.equal(a.segment(42), b.segment(42));
  assert.match(a.segment(42), /^\/api\/cameras\/cam-1\/stream\?hls=seg&n=42&exp=\d+&tk=[\w-]+$/);
  assert.match(a.init(3), /\?hls=init&v=3&/);
});

test('el token de una URL se acepta para su cámara mientras no caduca', () => {
  const now = Date.now();
  const { exp, tk } = sig(hlsUrls(SECRET, CAM, now).segment(1));
  assert.equal(verifyHlsToken(SECRET, CAM, tk, exp, now), true);
  // Dura al menos 30 min y como mucho 45 (rejilla de 15).
  const left = hlsExpiry(now) - now;
  assert.ok(left >= 30 * 60_000 && left <= 45 * 60_000);
});

test('se rechaza caducado, para otra cámara, con otro secreto o manipulado', () => {
  const now = Date.now();
  const { exp, tk } = sig(hlsUrls(SECRET, CAM, now).playlist);
  assert.equal(verifyHlsToken(SECRET, CAM, tk, exp, Number(exp) + 1), false);
  assert.equal(verifyHlsToken(SECRET, 'cam-2', tk, exp, now), false);
  assert.equal(verifyHlsToken('otro', CAM, tk, exp, now), false);
  assert.equal(verifyHlsToken(SECRET, CAM, `${tk}x`, exp, now), false);
  assert.equal(verifyHlsToken(SECRET, CAM, tk, String(Number(exp) + HLS_TOKEN_GRID_MS), now), false);
  assert.equal(verifyHlsToken(SECRET, CAM, null, exp, now), false);
  assert.equal(verifyHlsToken(SECRET, CAM, tk, null, now), false);
});
