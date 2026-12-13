import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  greenCount,
  markableInApp,
  markableOnKiosk,
  parseChallengeInput,
  parseRewardInput,
  weekCells,
  weekDays,
  weekStart,
  type ChallengeRow,
  type MarkRow,
} from './family-challenges-logic.ts';

const daily: ChallengeRow = { id: 'c1', memberId: 'leo', title: 'Recoger', emoji: null, weekdays: [0, 1, 2, 3, 4, 5, 6] };
const weekend: ChallengeRow = { ...daily, id: 'c2', weekdays: [5, 6] };

test('la semana empieza en lunes, también en domingo', () => {
  assert.equal(weekStart('2026-12-07'), '2026-12-07'); // lunes
  assert.equal(weekStart('2026-12-12'), '2026-12-07'); // sábado
  assert.equal(weekStart('2026-12-13'), '2026-12-07'); // domingo
  assert.equal(weekStart('2027-01-01'), '2026-12-28'); // cambio de año
  assert.deepEqual(weekDays('2026-12-28').slice(3, 6), ['2026-12-31', '2027-01-01', '2027-01-02']);
});

test('el iPad sólo marca lo de hoy y que toque', () => {
  const today = '2026-12-09'; // miércoles
  assert.equal(markableOnKiosk(daily, today, today), true);
  assert.equal(markableOnKiosk(daily, '2026-12-08', today), false);
  assert.equal(markableOnKiosk(weekend, today, today), false);
});

test('la app marca esta semana y la anterior, nunca el futuro', () => {
  const today = '2026-12-09';
  assert.equal(markableInApp(daily, '2026-11-30', today), true); // lunes de la anterior
  assert.equal(markableInApp(daily, '2026-11-29', today), false);
  assert.equal(markableInApp(daily, '2026-12-10', today), false);
  assert.equal(markableInApp(weekend, '2026-12-08', today), false);
  assert.equal(markableInApp(weekend, '2026-12-06', today), true);
});

test('las celdas de la semana y las verdes', () => {
  const marks: MarkRow[] = [
    { challengeId: 'c1', day: '2026-12-07', level: 'green' },
    { challengeId: 'c1', day: '2026-12-08', level: 'orange' },
    { challengeId: 'c2', day: '2026-12-07', level: 'green' }, // lunes: no toca, no cuenta
    { challengeId: 'c2', day: '2026-12-12', level: 'green' },
    { challengeId: 'c1', day: '2026-11-30', level: 'green' }, // otra semana
  ];
  const cells = weekCells(weekend, marks, '2026-12-07');
  assert.deepEqual(
    cells.map((c) => [c.due, c.face]),
    [[false, null], [false, null], [false, null], [false, null], [false, null], [true, 'green'], [true, null]],
  );
  assert.equal(greenCount([daily, weekend], marks, '2026-12-07'), 2);
});

test('validación de reto y premio', () => {
  const ok = parseChallengeInput({ title: ' Dientes ', emoji: '🦷', memberId: 'leo', weekdays: [3, 1, 3] });
  assert.deepEqual(ok, { ok: true, value: { title: 'Dientes', emoji: '🦷', memberId: 'leo', weekdays: [1, 3] } });
  assert.deepEqual(parseChallengeInput({ title: '', memberId: 'leo', weekdays: [1] }), { ok: false, error: 'title_required' });
  assert.deepEqual(parseChallengeInput({ title: 'x', weekdays: [1] }), { ok: false, error: 'member_required' });
  assert.deepEqual(parseChallengeInput({ title: 'x', memberId: 'leo', weekdays: [] }), { ok: false, error: 'weekdays_required' });
  assert.deepEqual(parseRewardInput({ goal: '', prize: '' }), { ok: true, value: null });
  assert.deepEqual(parseRewardInput({ goal: '5', prize: ' Peli ' }), { ok: true, value: { goal: 5, prize: 'Peli' } });
  assert.deepEqual(parseRewardInput({ goal: '0', prize: 'x' }), { ok: false, error: 'goal_range' });
  assert.deepEqual(parseRewardInput({ goal: '', prize: 'x' }), { ok: false, error: 'goal_range' });
});
