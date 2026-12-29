import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isDue, sinceDay, type CheckState } from './schedule.ts';

const at = (iso: string) => new Date(iso);
const state = (s: Partial<CheckState> = {}): CheckState => ({ lastCheckedAt: null, lastAttemptAt: null, lastError: null, ...s });

test('it runs from nine in Madrid, in winter and in summer time', () => {
  assert.equal(isDue(state(), at('2026-01-15T07:59:00Z')), false);
  assert.equal(isDue(state(), at('2026-01-15T08:00:00Z')), true);
  assert.equal(isDue(state(), at('2026-07-15T06:59:00Z')), false);
  assert.equal(isDue(state(), at('2026-07-15T07:00:00Z')), true);
  // El día del cambio de hora de marzo.
  assert.equal(isDue(state(), at('2026-03-29T07:00:00Z')), true);
});

test('once a day, and the missed one as soon as the server is back', () => {
  const lastCheckedAt = at('2026-01-15T08:01:00Z');
  assert.equal(isDue(state({ lastCheckedAt }), at('2026-01-15T20:00:00Z')), false);
  assert.equal(isDue(state({ lastCheckedAt }), at('2026-01-16T07:00:00Z')), false);
  assert.equal(isDue(state({ lastCheckedAt }), at('2026-01-16T11:00:00Z')), true);
});

test('a check made before nine does not replace the daily one', () => {
  assert.equal(isDue(state({ lastCheckedAt: at('2026-01-15T06:00:00Z') }), at('2026-01-15T08:05:00Z')), true);
});

test('failures wait an hour and a rejected password stops it', () => {
  const lastAttemptAt = at('2026-01-15T08:00:00Z');
  assert.equal(isDue(state({ lastAttemptAt, lastError: 'usage_limit' }), at('2026-01-15T08:50:00Z')), false);
  assert.equal(isDue(state({ lastAttemptAt, lastError: 'usage_limit' }), at('2026-01-15T09:00:00Z')), true);
  assert.equal(isDue(state({ lastError: 'mail_auth' }), at('2026-01-15T12:00:00Z')), false);
});

test('it looks back a week at first, then from the day before the last check', () => {
  const now = at('2026-05-20T09:00:00Z');
  assert.equal(sinceDay(null, now), '2026-05-13');
  assert.equal(sinceDay(at('2026-05-19T07:00:00Z'), now), '2026-05-18');
  assert.equal(sinceDay(at('2026-01-01T07:00:00Z'), now), '2026-04-20');
});
