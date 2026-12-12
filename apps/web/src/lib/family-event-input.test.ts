import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEventInput } from './family-event-input.ts';

const base = {
  title: 'Pediatra',
  category: 'medical',
  memberIds: ['leo'],
  allDay: false,
  startDate: '2026-12-14',
  startTime: '10:00',
  endTime: '10:30',
  repeat: { freq: 'none', weekdays: [], until: null },
};
const ok = (raw: unknown) => {
  const r = parseEventInput(raw);
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
};
const err = (raw: unknown) => {
  const r = parseEventInput(raw);
  assert.ok(!r.ok, 'se esperaba un error');
  return r.error;
};

test('cita con hora: instantes UTC desde la hora de Madrid', () => {
  const v = ok(base);
  assert.equal(v.startsAt!.toISOString(), '2026-12-14T09:00:00.000Z');
  assert.equal(v.endsAt!.toISOString(), '2026-12-14T09:30:00.000Z');
  assert.equal(v.rrule, null);
  assert.equal(v.startDate, null);
});

test('sin hora de fin dura una hora', () => {
  const v = ok({ ...base, endTime: '' });
  assert.equal(v.endsAt!.getTime() - v.startsAt!.getTime(), 3_600_000);
});

test('el fin no puede ser anterior al inicio', () => {
  assert.equal(err({ ...base, endTime: '09:00' }), 'end_before_start');
  assert.equal(err({ ...base, allDay: true, endDate: '2026-12-13' }), 'end_before_start');
});

test('con hora, la hora de inicio es obligatoria', () => {
  assert.equal(err({ ...base, startTime: '' }), 'time_required');
});

test('día completo: fechas, sin horas y sin recordatorio', () => {
  const v = ok({ ...base, allDay: true, title: 'Vienen los abuelos', category: 'visit', memberIds: [], remindMinutes: 60 });
  assert.deepEqual([v.startDate, v.endDate, v.startsAt, v.endsAt, v.remindMinutes], ['2026-12-14', '2026-12-14', null, null, null]);
});

test('clase semanal: el inicio salta al primer día elegido y se construye la regla', () => {
  const v = ok({ ...base, title: 'Natación', startTime: '17:30', endTime: '18:15', repeat: { freq: 'weekly', weekdays: [3, 1], until: '2027-06-20' } });
  // 2026-12-14 es lunes → primer martes = 15
  assert.equal(v.startsAt!.toISOString(), '2026-12-15T16:30:00.000Z');
  assert.equal(v.rrule, 'FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270620');
});

test('repetición semanal sin días, o hasta antes del inicio, se rechaza', () => {
  assert.equal(err({ ...base, repeat: { freq: 'weekly', weekdays: [], until: null } }), 'weekdays_required');
  assert.equal(err({ ...base, repeat: { freq: 'monthly', weekdays: [], until: '2026-12-01' } }), 'until_before_start');
});

test('recordatorio: sólo 15 min, 1 h o 1 día', () => {
  assert.equal(ok({ ...base, remindMinutes: 60 }).remindMinutes, 60);
  assert.equal(ok({ ...base, remindMinutes: null }).remindMinutes, null);
  assert.equal(err({ ...base, remindMinutes: 30 }), 'invalid_reminder');
});

test('título obligatorio y campos con tope', () => {
  assert.equal(err({ ...base, title: '   ' }), 'title_required');
  assert.equal(err({ ...base, title: 'x'.repeat(121) }), 'title_too_long');
  assert.equal(err({ ...base, location: 'x'.repeat(121) }), 'location_too_long');
  assert.equal(err({ ...base, startDate: '2026-02-30' }), 'invalid_date');
  assert.equal(err({ ...base, startTime: '25:00' }), 'invalid_time');
});

test('miembros repetidos se deduplican y espacios vacíos pasan a null', () => {
  const v = ok({ ...base, memberIds: ['a', 'a', 'b'], location: '  ', notes: '' });
  assert.deepEqual(v.memberIds, ['a', 'b']);
  assert.equal(v.location, null);
  assert.equal(v.notes, null);
});
