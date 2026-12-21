import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addChannel,
  followList,
  moveChannel,
  nextIdleTicks,
  phaseOf,
  pickChannel,
  removeChannel,
  setManual,
  updateSessions,
  type Lookup,
  type Sessions,
} from './streaming-follow.ts';

const now = new Date('2027-01-10T20:00:00Z');
const marks = () => ({ joinAfterMin: 90, leaveAfterMin: 270 });

function live(streamId: string, minutesAgo: number): Lookup {
  return {
    status: 'live',
    streamId,
    channelId: 1,
    startedAt: new Date(now.getTime() - minutesAgo * 60_000),
    gameName: 'Game',
    gameId: '2',
  };
}

const order = ['first', 'second'];

function sessionsFor(lookups: Record<string, Lookup>, previous: Sessions = {}): Sessions {
  return updateSessions(order, previous, lookups, marks);
}

function pick(sessions: Sessions, armed = true, idleTicks = 2) {
  return pickChannel({ order, sessions, armed, idleTicks, now });
}

test('late arrival: a broadcast past its exit window is never joined', () => {
  const sessions = sessionsFor({ first: live('1', 280), second: { status: 'offline' } });
  assert.equal(phaseOf(sessions.first, now), 'past');
  assert.equal(pick(sessions), null);
});

test('the marks of a broadcast are drawn only once', () => {
  let draws = 0;
  const draw = () => ({ joinAfterMin: 60 + draws++, leaveAfterMin: 250 });
  const first = updateSessions(['first'], {}, { first: live('1', 10) }, draw);
  const again = updateSessions(['first'], first, { first: live('1', 14) }, draw);
  assert.equal(again.first?.joinAfterMin, 60);
  assert.equal(draws, 1);
  const flicker = updateSessions(['first'], again, { first: { status: 'offline' } }, draw);
  const back = updateSessions(['first'], flicker, { first: live('1', 20) }, draw);
  assert.equal(back.first?.joinAfterMin, 60);
  const next = updateSessions(['first'], back, { first: live('2', 0) }, draw);
  assert.equal(next.first?.joinAfterMin, 61);
});

test('first channel offline: the second is watched inside its window', () => {
  const sessions = sessionsFor({ first: { status: 'offline' }, second: live('2', 100) });
  assert.deepEqual(pick(sessions), { login: 'second', manual: false });
});

test('higher priority becomes eligible: watching moves up', () => {
  const early = sessionsFor({ first: live('1', 30), second: live('2', 100) });
  assert.equal(pick(early)?.login, 'second');
  const later = sessionsFor({ first: live('1', 95), second: live('2', 165) }, early);
  assert.equal(pick(later)?.login, 'first');
});

test('stream ends: the next eligible channel is watched', () => {
  const both = sessionsFor({ first: live('1', 100), second: live('2', 100) });
  assert.equal(pick(both)?.login, 'first');
  const ended = sessionsFor({ first: { status: 'offline' }, second: live('2', 101) }, both);
  assert.equal(pick(ended)?.login, 'second');
});

test('a failed lookup is not treated as offline', () => {
  const before = sessionsFor({ first: live('1', 100), second: { status: 'offline' } });
  const after = sessionsFor({ first: { status: 'unknown' } }, before);
  assert.equal(pick(after)?.login, 'first');
});

test('only after two checks without mining, and drops coming back stop it', () => {
  const sessions = sessionsFor({ first: live('1', 100), second: { status: 'offline' } });
  let idle = nextIdleTicks(0, false);
  assert.equal(pick(sessions, true, idle), null);
  idle = nextIdleTicks(idle, false);
  assert.equal(pick(sessions, true, idle)?.login, 'first');
  idle = nextIdleTicks(idle, true);
  assert.equal(pick(sessions, true, idle), null);
});

test('disarmed automation watches nobody', () => {
  const sessions = sessionsFor({ first: live('1', 100), second: { status: 'offline' } });
  assert.equal(pick(sessions, false), null);
});

test('manual switch takes control until that broadcast ends', () => {
  const sessions = sessionsFor({ first: live('1', 100), second: live('2', 10) });
  const on = setManual(sessions, 'second', true);
  assert.deepEqual(pick(on, false, 0), { login: 'second', manual: true });
  const off = setManual(sessions, 'first', false);
  assert.equal(pick(off), null);
  const sameStream = sessionsFor({ first: live('1', 104), second: live('2', 14) }, off);
  assert.equal(pick(sameStream), null);
  const newStream = sessionsFor({ first: live('3', 100), second: { status: 'offline' } }, off);
  assert.equal(pick(newStream)?.login, 'first');
});

test('manual on moves from one channel to the other', () => {
  const sessions = sessionsFor({ first: live('1', 10), second: live('2', 10) });
  const moved = setManual(setManual(sessions, 'first', true), 'second', true);
  assert.equal(moved.first?.manual, undefined);
  assert.equal(pick(moved)?.login, 'second');
});

test('the list keeps its order and starts from the single channel of before', () => {
  assert.deepEqual(followList(null, 'Someone'), ['someone']);
  assert.deepEqual(followList([], 'Someone'), []);
  const list = addChannel(addChannel(['a'], 'b'), 'a');
  assert.deepEqual(list, ['a', 'b']);
  assert.deepEqual(moveChannel(list, 'b', -1), ['b', 'a']);
  assert.deepEqual(moveChannel(list, 'a', -1), ['a', 'b']);
  assert.deepEqual(removeChannel(list, 'a'), ['b']);
});
