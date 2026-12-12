import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignToWeekday,
  buildRRule,
  expandSeries,
  MAX_OCCURRENCES,
  parseRepeat,
  weekdayOf,
  type Series,
} from './family-recurrence.ts';
import { madridInstant, madridWallClock } from './madrid-time.ts';

/** Serie con hora: empieza a las 17:30 de Madrid del día dado y dura 1 h. */
function timed(day: string, rrule: string | null, exdates: string[] = [], hh = 17, mm = 30): Series {
  const startsAt = madridInstant(day, hh, mm);
  return {
    allDay: false,
    startDate: null,
    endDate: null,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    rrule,
    exdates,
  };
}
const allDaySeries = (start: string, end: string, rrule: string | null = null, exdates: string[] = []): Series => ({
  allDay: true,
  startDate: start,
  endDate: end,
  startsAt: null,
  endsAt: null,
  rrule,
  exdates,
});

test('weekday helpers: lunes = 0', () => {
  assert.equal(weekdayOf('2026-12-14'), 0); // lunes
  assert.equal(weekdayOf('2026-12-20'), 6); // domingo
  assert.equal(alignToWeekday('2026-12-14', [1, 3]), '2026-12-15'); // lunes → martes
  assert.equal(alignToWeekday('2026-12-15', [1, 3]), '2026-12-15');
});

test('buildRRule / parseRepeat son inversas', () => {
  const w = buildRRule({ freq: 'weekly', weekdays: [3, 1, 1], until: '2027-06-20' }, '2026-12-15');
  assert.equal(w, 'FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270620');
  assert.deepEqual(parseRepeat(w), { freq: 'weekly', weekdays: [1, 3], until: '2027-06-20' });
  assert.equal(buildRRule({ freq: 'monthly', until: null }, '2026-12-31'), 'FREQ=MONTHLY;BYMONTHDAY=31');
  assert.equal(buildRRule({ freq: 'yearly', until: null }, '2026-03-08'), 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=8');
  assert.equal(parseRepeat(null), null);
  assert.throws(() => buildRRule({ freq: 'weekly', weekdays: [], until: null }, '2026-12-15'));
});

test('clase semanal martes y jueves hasta una fecha, nunca después', () => {
  const rule = buildRRule({ freq: 'weekly', weekdays: [1, 3], until: '2027-06-20' }, '2026-12-01');
  const occ = expandSeries(timed('2026-12-01', rule), '2026-12-01', '2027-12-31');
  assert.equal(occ[0]!.day, '2026-12-01');
  assert.equal(occ[1]!.day, '2026-12-03');
  const last = occ[occ.length - 1]!;
  assert.ok(last.day <= '2027-06-20', last.day);
  assert.equal(last.day, '2027-06-17'); // jueves; el martes 22 ya queda fuera
});

test('UNTIL es inclusivo: el día final conserva su hora', () => {
  // 2027-06-22 es martes
  const rule = buildRRule({ freq: 'weekly', weekdays: [1], until: '2027-06-22' }, '2027-06-15');
  const occ = expandSeries(timed('2027-06-15', rule), '2027-06-01', '2027-07-31');
  assert.deepEqual(occ.map((o) => o.day), ['2027-06-15', '2027-06-22']);
  const wall = madridWallClock(occ[1]!.start!);
  assert.deepEqual([wall.hour, wall.minute], [17, 30]);
});

test('cambio de hora de marzo: las 17:30 siguen siendo las 17:30', () => {
  // último domingo de marzo de 2027 = día 28
  const rule = buildRRule({ freq: 'weekly', weekdays: [1, 3], until: null }, '2027-03-23');
  const occ = expandSeries(timed('2027-03-23', rule), '2027-03-23', '2027-04-02');
  const byDay = Object.fromEntries(occ.map((o) => [o.day, o.start!.toISOString()]));
  assert.equal(byDay['2027-03-25'], '2027-03-25T16:30:00.000Z'); // CET (UTC+1)
  assert.equal(byDay['2027-03-30'], '2027-03-30T15:30:00.000Z'); // CEST (UTC+2)
  for (const o of occ) {
    const w = madridWallClock(o.start!);
    assert.deepEqual([w.hour, w.minute], [17, 30], o.day);
  }
});

test('cambio de hora de octubre', () => {
  // último domingo de octubre de 2026 = día 25
  const rule = buildRRule({ freq: 'weekly', weekdays: [1, 3], until: null }, '2026-10-20');
  const occ = expandSeries(timed('2026-10-20', rule), '2026-10-20', '2026-10-30');
  const byDay = Object.fromEntries(occ.map((o) => [o.day, o.start!.toISOString()]));
  assert.equal(byDay['2026-10-22'], '2026-10-22T15:30:00.000Z'); // CEST
  assert.equal(byDay['2026-10-27'], '2026-10-27T16:30:00.000Z'); // CET
});

test('mensual el día 31 salta los meses que no lo tienen', () => {
  const rule = buildRRule({ freq: 'monthly', until: null }, '2026-12-31');
  const occ = expandSeries(timed('2026-12-31', rule, [], 10, 0), '2026-12-01', '2027-06-30');
  assert.deepEqual(occ.map((o) => o.day), ['2026-12-31', '2027-01-31', '2027-03-31', '2027-05-31']);
});

test('anual el 29 de febrero sólo en años bisiestos', () => {
  const rule = buildRRule({ freq: 'yearly', until: null }, '2028-02-29');
  const occ = expandSeries(allDaySeries('2028-02-29', '2028-02-29', rule), '2028-01-01', '2033-01-01');
  assert.deepEqual(occ.map((o) => o.day), ['2028-02-29', '2032-02-29']);
});

test('una ocurrencia cancelada desaparece y el resto sigue', () => {
  const rule = buildRRule({ freq: 'weekly', weekdays: [1], until: null }, '2026-12-01');
  const occ = expandSeries(timed('2026-12-01', rule, ['2026-12-08']), '2026-12-01', '2026-12-31');
  assert.deepEqual(occ.map((o) => o.day), ['2026-12-01', '2026-12-15', '2026-12-22', '2026-12-29']);
});

test('tope de ocurrencias por serie', () => {
  const rule = buildRRule({ freq: 'weekly', weekdays: [0, 1, 2, 3, 4, 5, 6], until: null }, '2026-01-01');
  const all = expandSeries(timed('2026-01-01', rule), '2026-01-01', '2030-12-31');
  assert.equal(all.length, MAX_OCCURRENCES);
  assert.equal(expandSeries(timed('2026-01-01', rule), '2026-01-01', '2030-12-31', 5).length, 5);
});

test('ventana: sólo lo que cae dentro, aunque la serie empiece mucho antes', () => {
  const rule = buildRRule({ freq: 'weekly', weekdays: [1], until: null }, '2024-01-02');
  const occ = expandSeries(timed('2024-01-02', rule), '2026-12-10', '2026-12-20');
  assert.deepEqual(occ.map((o) => o.day), ['2026-12-15']);
});

test('sin regla: una sola ocurrencia, dentro o fuera de la ventana', () => {
  assert.equal(expandSeries(timed('2026-12-14', null), '2026-12-01', '2026-12-31').length, 1);
  assert.equal(expandSeries(timed('2026-12-14', null), '2027-01-01', '2027-01-31').length, 0);
  assert.equal(expandSeries(timed('2026-12-14', null, ['2026-12-14']), '2026-12-01', '2026-12-31').length, 0);
});

test('día completo de varios días toca la ventana aunque empiece antes', () => {
  const occ = expandSeries(allDaySeries('2026-12-24', '2026-12-27'), '2026-12-26', '2026-12-31');
  assert.equal(occ.length, 1);
  assert.deepEqual([occ[0]!.day, occ[0]!.endDay], ['2026-12-24', '2026-12-27']);
});

test('evento que cruza la medianoche tiene su fin en el día siguiente', () => {
  const s = timed('2026-12-31', null, [], 23, 30);
  const [o] = expandSeries(s, '2026-12-31', '2026-12-31');
  assert.deepEqual([o!.day, o!.endDay], ['2026-12-31', '2027-01-01']);
});

test('madridInstant: huecos y repeticiones del cambio de hora', () => {
  // 02:30 del 28-mar-2027 no existe en Madrid: se desplaza a 03:30 CEST = 01:30Z
  assert.equal(madridInstant('2027-03-28', 2, 30).toISOString(), '2027-03-28T01:30:00.000Z');
  // 02:30 del 25-oct-2026 ocurre dos veces: gana la primera (CEST, 00:30Z)
  assert.equal(madridInstant('2026-10-25', 2, 30).toISOString(), '2026-10-25T00:30:00.000Z');
  assert.equal(madridInstant('2026-12-14', 10, 0).toISOString(), '2026-12-14T09:00:00.000Z');
});
