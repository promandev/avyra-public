import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  APPLICATION_STATUSES,
  currentMark,
  groupOf,
  MAX_APPLICATION_NOTE_CHARS,
  newestFirst,
  parseEntry,
  trackOf,
  type ApplicationMark,
  type ApplicationStatus,
} from './application.ts';

let n = 0;
const mark = (status: ApplicationStatus, happenedOn: string): ApplicationMark => {
  n += 1;
  return { id: `id-${n}`, status, happenedOn, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() };
};
const states = (entries: ApplicationMark[]) => trackOf(entries).steps.map((s) => s.state);

test('a posting without entries is not sent and shows an empty track', () => {
  assert.equal(currentMark([]), null);
  assert.equal(groupOf(null, '2030-01-01'), 'not_sent');
  assert.deepEqual(states([]), ['empty', 'empty', 'empty', 'empty', 'empty']);
  assert.equal(trackOf([]).ending, null);
});

test('a backdated entry does not change the state', () => {
  const entries = [mark('rejected', '2026-03-10'), mark('sent', '2026-03-01')];
  assert.equal(currentMark(entries)?.status, 'rejected');
  assert.deepEqual(newestFirst(entries).map((e) => e.status), ['rejected', 'sent']);
});

test('on the same day the entry added last wins, whatever the input order', () => {
  const sent = mark('sent', '2026-03-01');
  const received = mark('received', '2026-03-01');
  assert.equal(currentMark([sent, received])?.status, 'received');
  assert.equal(currentMark([received, sent])?.status, 'received');
});

test('every state belongs to one group', () => {
  assert.deepEqual(
    APPLICATION_STATUSES.map((s) => groupOf(mark(s, '2026-03-01'), '2026-03-02')),
    ['active', 'active', 'active', 'active', 'active', 'closed', 'closed'],
  );
});

test('a skipped step stays empty but counts as passed', () => {
  const { steps } = trackOf([mark('sent', '2026-03-01'), mark('in_process', '2026-03-09')]);
  assert.deepEqual(steps.map((s) => s.state), ['done', 'empty', 'current', 'empty', 'empty']);
  assert.deepEqual(steps.map((s) => s.reached), [true, true, true, false, false]);
  assert.equal(steps[1]?.date, null);
});

test('a rejection cuts the track after the furthest step', () => {
  const track = trackOf([mark('sent', '2026-03-01'), mark('technical_test', '2026-03-05'), mark('rejected', '2026-03-10')]);
  assert.deepEqual(track.steps.map((s) => s.status), ['sent', 'received', 'in_process', 'technical_test']);
  assert.deepEqual(track.ending, { status: 'rejected', date: '2026-03-10' });
});

test('closed with nothing before shows only the ending', () => {
  const track = trackOf([mark('no_reply', '2026-03-10')]);
  assert.equal(track.steps.length, 0);
  assert.equal(track.ending?.status, 'no_reply');
});

test('an application reopened after no reply gets its whole track back', () => {
  const track = trackOf([mark('sent', '2026-03-01'), mark('no_reply', '2026-03-20'), mark('in_process', '2026-03-25')]);
  assert.equal(track.ending, null);
  assert.deepEqual(track.steps.map((s) => s.state), ['done', 'empty', 'current', 'empty', 'empty']);
});

const now = new Date('2026-03-10T12:00:00Z');
const parse = (over: Record<string, unknown>) => parseEntry({ status: 'sent', happenedOn: '2026-03-10', ...over }, now);

test('valid entries are trimmed and an empty note is null', () => {
  assert.deepEqual(parse({ note: '  hello ' }), { entry: { status: 'sent', happenedOn: '2026-03-10', note: 'hello' } });
  assert.deepEqual(parse({ note: '   ' }), { entry: { status: 'sent', happenedOn: '2026-03-10', note: null } });
});

test('unknown states and "not sent" are refused', () => {
  for (const status of ['not_sent', 'ready', '', null, undefined]) assert.deepEqual(parse({ status }), { problem: 'invalid_status' });
  for (const input of [null, 'x', 3, []]) assert.deepEqual(parseEntry(input, now), { problem: 'invalid_status' });
});

test('open applications are archived two calendar months after the last entry', () => {
  const on = (happenedOn: string, today: string) => groupOf(mark('sent', happenedOn), today);
  assert.equal(on('2026-11-30', '2027-01-29'), 'active');
  assert.equal(on('2026-11-30', '2027-01-30'), 'archived');
  assert.equal(on('2026-11-30', '2027-01-31'), 'archived');
  assert.equal(on('2026-12-31', '2027-02-27'), 'active');
  assert.equal(on('2026-12-31', '2027-02-28'), 'archived');
  assert.equal(on('2027-12-31', '2028-02-28'), 'active');
  assert.equal(on('2027-12-31', '2028-02-29'), 'archived');
  assert.deepEqual(
    APPLICATION_STATUSES.map((s) => groupOf(mark(s, '2026-01-01'), '2026-12-01')),
    ['archived', 'archived', 'archived', 'archived', 'archived', 'closed', 'closed'],
  );
});

test('a late entry brings an archived application back', () => {
  const entries = [mark('sent', '2026-01-01')];
  assert.equal(groupOf(currentMark(entries), '2026-06-01'), 'archived');
  entries.push(mark('in_process', '2026-06-01'));
  assert.equal(groupOf(currentMark(entries), '2026-06-01'), 'active');
});

test('dates have to exist and not be in the future, with a day of margin', () => {
  for (const happenedOn of ['2026-02-30', '10/03/2026', '', '0001-01-01', null]) assert.deepEqual(parse({ happenedOn }), { problem: 'invalid_date' });
  assert.ok('entry' in parse({ happenedOn: '2026-03-11' }));
  assert.deepEqual(parse({ happenedOn: '2026-03-12' }), { problem: 'future_date' });
});

test('long notes are refused', () => {
  assert.ok('entry' in parse({ note: 'a'.repeat(MAX_APPLICATION_NOTE_CHARS) }));
  assert.deepEqual(parse({ note: 'a'.repeat(MAX_APPLICATION_NOTE_CHARS + 1) }), { problem: 'note_too_long' });
});

test('nothing that talks to the model reads the application history', () => {
  for (const file of ['prompt.ts', 'jobs.ts', 'service.ts', 'runtime.ts', 'worker.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /cvApplicationEvents|ApplicationEntr|\.\/application/, file);
  }
});
