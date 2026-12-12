import { test } from 'node:test';
import assert from 'node:assert/strict';

import { digestDay, digestMessage, dueReminders, isReminderDue, reminderMessage } from './family-reminder-logic.ts';
import type { AgendaEntry } from './family-types.ts';
import { madridInstant } from './madrid-time.ts';

const names = new Map([
  ['m1', 'Leo'],
  ['m2', 'Nora'],
]);

function entry(over: Partial<AgendaEntry> = {}): AgendaEntry {
  return {
    key: 'event:e1:2026-12-14:2026-12-14',
    source: 'event',
    sourceId: 'e1',
    title: 'Pediatra',
    category: 'medical',
    allDay: false,
    day: '2026-12-14',
    startDay: '2026-12-14',
    endDay: '2026-12-14',
    start: madridInstant('2026-12-14', 10, 0),
    end: madridInstant('2026-12-14', 11, 0),
    memberIds: ['m1'],
    color: '#0091FF',
    readOnly: false,
    location: null,
    recurring: false,
    ...over,
  };
}

test('resumen: sólo de 20:00 a 20:09 de Madrid, y es el de mañana', () => {
  assert.equal(digestDay(madridInstant('2026-12-13', 19, 59)), null);
  assert.equal(digestDay(madridInstant('2026-12-13', 20, 0)), '2026-12-14');
  assert.equal(digestDay(madridInstant('2026-12-13', 20, 9)), '2026-12-14');
  assert.equal(digestDay(madridInstant('2026-12-13', 20, 10)), null);
  // En verano las 20:00 de Madrid son las 18:00 UTC.
  assert.equal(digestDay(new Date('2027-07-31T18:05:00Z')), '2027-08-01');
});

test('recordatorio: dentro de sus 10 minutos, ni antes ni tarde', () => {
  const start = madridInstant('2026-12-14', 10, 0);
  assert.equal(isReminderDue(start, 60, madridInstant('2026-12-14', 8, 59)), false);
  assert.equal(isReminderDue(start, 60, madridInstant('2026-12-14', 9, 0)), true);
  assert.equal(isReminderDue(start, 60, madridInstant('2026-12-14', 9, 9)), true);
  // La app estuvo parada de 08:30 a 09:30: ese aviso se salta.
  assert.equal(isReminderDue(start, 60, madridInstant('2026-12-14', 9, 30)), false);
});

test('una ocurrencia que sale en dos días avisa una sola vez, y lo que no lleva aviso, nunca', () => {
  const first = entry();
  const second = entry({ key: 'otra', day: '2026-12-15' });
  const other = entry({ sourceId: 'e2' });
  const found = dueReminders(
    [first, second, other, entry({ source: 'calendar' })],
    new Map([['e1', 15]]),
    madridInstant('2026-12-14', 9, 45),
  );
  assert.deepEqual(
    found.map((r) => r.key),
    [`remind:e1:${first.start!.toISOString()}`],
  );
});

test('el recordatorio lleva título, hora y para quién', () => {
  const reminder = { key: 'k', entry: entry({ memberIds: ['m1', 'm2'] }), remindMinutes: 60 };
  const message = reminderMessage(reminder, names, madridInstant('2026-12-14', 9, 0));
  assert.equal(message.title, 'Pediatra');
  assert.equal(message.body, '10:00 · Leo, Nora');
  assert.equal(message.tag, 'family-event-e1');
});

test('con un día de antelación dice que es mañana; sin personas, que es de todos', () => {
  const reminder = { key: 'k', entry: entry({ memberIds: [], location: 'Centro de salud' }), remindMinutes: 1440 };
  const message = reminderMessage(reminder, names, madridInstant('2026-12-13', 10, 0));
  assert.equal(message.body, 'Mañana 10:00 · Toda la familia · Centro de salud');
});

test('resumen: con horas, cumpleaños y personas; vacío no se manda', () => {
  assert.equal(digestMessage([], names), null);
  const message = digestMessage(
    [
      entry({ source: 'birthday', title: 'Nora', age: 8, allDay: true, start: null }),
      entry(),
      entry({ title: 'Natación', start: madridInstant('2026-12-14', 17, 30), memberIds: ['m2'] }),
    ],
    names,
  );
  assert.equal(message?.body, '🎂 Cumpleaños de Nora (8)\n10:00 · Pediatra (Leo)\n17:30 · Natación (Nora)');
});

test('resumen muy largo: se recorta y dice cuántos faltan', () => {
  const message = digestMessage(
    Array.from({ length: 11 }, (_, i) => entry({ sourceId: `e${i}` })),
    names,
  );
  assert.equal(message?.body.split('\n').length, 9);
  assert.match(message!.body, /… y 3 más$/);
});
