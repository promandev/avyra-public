import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bearerCvToken, CV_TOKEN_PREFIX, generateCvToken, hashCvToken, sameHash } from './token.ts';

test('tokens are prefixed, long and unique', () => {
  const a = generateCvToken();
  const b = generateCvToken();
  assert.ok(a.startsWith(CV_TOKEN_PREFIX));
  assert.equal(a.length, CV_TOKEN_PREFIX.length + 43);
  assert.notEqual(a, b);
});

test('the hash is a stable sha256 and never the token itself', () => {
  const token = generateCvToken();
  assert.match(hashCvToken(token), /^[0-9a-f]{64}$/);
  assert.equal(hashCvToken(token), hashCvToken(token));
  assert.ok(!hashCvToken(token).includes(token));
});

test('only well-formed bearer CV tokens are accepted', () => {
  const token = generateCvToken();
  assert.equal(bearerCvToken(`Bearer ${token}`), token);
  assert.equal(bearerCvToken(`bearer ${token} `), token);
  assert.equal(bearerCvToken(token), null);
  assert.equal(bearerCvToken('Bearer kiosk_abc'), null);
  assert.equal(bearerCvToken('Bearer avcv_short'), null);
  assert.equal(bearerCvToken(null), null);
});

test('hash comparison', () => {
  const h = hashCvToken(generateCvToken());
  assert.equal(sameHash(h, h), true);
  assert.equal(sameHash(h, hashCvToken(generateCvToken())), false);
  assert.equal(sameHash(h, ''), false);
});
