import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgenda,
  filterAgendaByMember,
  groupByDay,
  type AgendaEventRow,
  type AgendaMember,
  type ExternalOccurrence,
} from './family-agenda-merge.ts';
import { buildRRule } from './family-recurrence.ts';
import { FAMILY_COLOR } from './family-types.ts';
import { madridInstant } from './madrid-time.ts';

const members: AgendaMember[] = [
  { id: 'leo', name: 'Leo', color: '#0091FF', birthDate: '2023-12-15' },
  { id: 'mum', name: 'Mamá', color: '#D6409F', birthDate: null },
];

const timedEvent = (over: Partial<AgendaEventRow> & { id: string; title: string; day: string; time: [number, number] }): AgendaEventRow => {
  const startsAt = madridInstant(over.day, over.time[0], over.time[1]);
  return {
    category: 'event',
    allDay: false,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 1_800_000),
    startDate: null,
    endDate: null,
    location: null,
    rrule: null,
    exdates: [],
    memberIds: [],
    ...over,
  };
};

const pediatra = timedEvent({ id: 'e1', title: 'Pediatra', day: '2026-12-14', time: [10, 0], category: 'medical', memberIds: ['leo'] });
const natacion = timedEvent({
  id: 'e2',
  title: 'Natación',
  day: '2026-12-15',
  time: [17, 30],
  category: 'school',
  memberIds: ['leo'],
  rrule: buildRRule({ freq: 'weekly', weekdays: [1, 3], until: null }, '2026-12-15'),
  exdates: ['2026-12-17'],
});
const abuelos: AgendaEventRow = {
  id: 'e3', title: 'Vienen los abuelos', category: 'visit', allDay: true, startsAt: null, endsAt: null,
  startDate: '2026-12-19', endDate: '2026-12-20', location: null, rrule: null, exdates: [], memberIds: [],
};
const google: ExternalOccurrence = {
  calendarId: 'c1', uid: 'u1', kind: 'calendar', title: 'Reunión', allDay: false, day: '2026-12-14',
  endDay: '2026-12-14', start: madridInstant('2026-12-14', 9, 0), end: madridInstant('2026-12-14', 9, 30),
  location: null, color: '#123456', memberId: 'mum',
};
const match: ExternalOccurrence = {
  calendarId: 'c2', uid: 'm1', kind: 'match', title: 'Atlético - Osasuna', allDay: false, day: '2026-12-14',
  endDay: '2026-12-14', start: madridInstant('2026-12-14', 21, 0), end: madridInstant('2026-12-14', 22, 45),
  location: 'Metropolitano', color: '#CB3524', memberId: null,
};

const input = { members, events: [pediatra, natacion, abuelos], external: [google, match], fromDay: '2026-12-12', toDay: '2026-12-21' };

test('mezcla eventos, cumpleaños y calendarios, ordenados por día y hora', () => {
  const list = buildAgenda(input);
  assert.deepEqual(
    list.filter((e) => e.day === '2026-12-14').map((e) => `${e.source}:${e.title}`),
    ['calendar:Reunión', 'event:Pediatra', 'match:Atlético - Osasuna'],
  );
});

test('evento con una persona usa su color; sin personas, el de la familia', () => {
  const list = buildAgenda(input);
  assert.equal(list.find((e) => e.title === 'Pediatra')!.color, '#0091FF');
  assert.equal(list.find((e) => e.title === 'Vienen los abuelos')!.color, FAMILY_COLOR);
  assert.equal(list.find((e) => e.title === 'Reunión')!.color, '#123456');
});

test('la ocurrencia cancelada no aparece y las demás sí', () => {
  const days = buildAgenda(input).filter((e) => e.title === 'Natación').map((e) => e.day);
  assert.deepEqual(days, ['2026-12-15', '2026-12-22'].filter((d) => d <= '2026-12-21'));
});

test('cumpleaños automático con la edad y sin editar', () => {
  const b = buildAgenda(input).find((e) => e.source === 'birthday')!;
  assert.deepEqual([b.day, b.age, b.readOnly, b.allDay], ['2026-12-15', 3, true, true]);
});

test('día completo de varios días sale en cada día; los de día completo van primero', () => {
  const list = buildAgenda(input);
  assert.deepEqual(list.filter((e) => e.title === 'Vienen los abuelos').map((e) => e.day), ['2026-12-19', '2026-12-20']);
  const d15 = list.filter((e) => e.day === '2026-12-15');
  assert.equal(d15[0]!.source, 'birthday');
});

test('lo externo es de sólo lectura y lo propio no', () => {
  const list = buildAgenda(input);
  assert.equal(list.find((e) => e.source === 'calendar')!.readOnly, true);
  assert.equal(list.find((e) => e.title === 'Pediatra')!.readOnly, false);
});

test('filtro por persona: lo suyo, lo de toda la familia y su calendario ligado', () => {
  const list = buildAgenda(input);
  const leo = filterAgendaByMember(list, 'leo').map((e) => e.title);
  assert.ok(leo.includes('Pediatra') && leo.includes('Natación'));
  assert.ok(leo.includes('Vienen los abuelos'), 'toda la familia');
  assert.ok(leo.includes('Atlético - Osasuna'), 'partido sin persona = toda la familia');
  assert.ok(!leo.includes('Reunión'), 'calendario de mamá no sale con el filtro de Leo');
  const mum = filterAgendaByMember(list, 'mum').map((e) => e.title);
  assert.ok(mum.includes('Reunión') && !mum.includes('Pediatra'));
});

test('persona borrada: el evento sigue y deja de listarla', () => {
  const list = buildAgenda({ ...input, members: [members[1]!], events: [pediatra] });
  const e = list.find((x) => x.title === 'Pediatra')!;
  assert.deepEqual(e.memberIds, []);
  assert.equal(e.color, FAMILY_COLOR);
});

test('groupByDay rellena los días vacíos del rango', () => {
  const days = groupByDay(buildAgenda(input), { fromDay: '2026-12-12', toDay: '2026-12-16' });
  assert.deepEqual(days.map((d) => d.day), ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  assert.equal(days[0]!.entries.length, 0);
});
