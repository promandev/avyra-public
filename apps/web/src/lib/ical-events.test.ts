import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressesInFeedUrl, parseCalendar } from './ical-events.ts';

const cal = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//ES', 'X-WR-CALNAME:Prueba', ...events, 'END:VCALENDAR'].join('\r\n');
const event = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');

test('hora UTC, hora flotante y día completo caen en el día de Madrid', () => {
  const { calName, occurrences } = parseCalendar(
    cal(
      event('UID:utc', 'SUMMARY:UTC', 'DTSTART:20260609T223000Z', 'DTEND:20260609T233000Z', 'LOCATION:Sala'),
      event('UID:flota', 'SUMMARY:Flotante', 'DTSTART:20260610T173000', 'DTEND:20260610T183000'),
      event('UID:dias', 'SUMMARY:Dos días', 'DTSTART;VALUE=DATE:20260612', 'DTEND;VALUE=DATE:20260614'),
    ),
    '2026-06-01',
    '2026-06-30',
  );
  assert.equal(calName, 'Prueba');
  const by = Object.fromEntries(occurrences.map((o) => [o.uid, o]));
  assert.equal(by.utc!.day, '2026-06-10'); // 00:30 en Madrid
  assert.equal(by.utc!.location, 'Sala');
  assert.equal(by.flota!.start!.toISOString(), '2026-06-10T15:30:00.000Z');
  assert.deepEqual([by.dias!.allDay, by.dias!.day, by.dias!.endDay], [true, '2026-06-12', '2026-06-13']);
});

test('TZID con su VTIMEZONE se respeta', () => {
  const zone = [
    'BEGIN:VTIMEZONE', 'TZID:America/New_York',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'END:VTIMEZONE',
  ].join('\r\n');
  const { occurrences } = parseCalendar(
    cal(zone, event('UID:ny', 'SUMMARY:NY', 'DTSTART;TZID=America/New_York:20260610T090000', 'DTEND;TZID=America/New_York:20260610T100000')),
    '2026-06-10',
    '2026-06-10',
  );
  assert.equal(occurrences[0]!.start!.toISOString(), '2026-06-10T13:00:00.000Z');
});

test('serie semanal con una fecha quitada, otra movida y otra cancelada', () => {
  const { occurrences } = parseCalendar(
    cal(
      event('UID:s', 'SUMMARY:Clase', 'DTSTART:20240101T180000', 'DTEND:20240101T190000', 'RRULE:FREQ=WEEKLY', 'EXDATE:20260608T180000'),
      event('UID:s', 'RECURRENCE-ID:20260615T180000', 'SUMMARY:Clase movida', 'DTSTART:20260616T180000', 'DTEND:20260616T190000'),
      event('UID:s', 'RECURRENCE-ID:20260622T180000', 'SUMMARY:Clase', 'STATUS:CANCELLED', 'DTSTART:20260622T180000', 'DTEND:20260622T190000'),
    ),
    '2026-06-01',
    '2026-06-30',
  );
  assert.deepEqual(
    occurrences.map((o) => `${o.day} ${o.title}`),
    ['2026-06-01 Clase', '2026-06-16 Clase movida', '2026-06-29 Clase'],
  );
});

test('lo que queda fuera del rango no sale y la basura lanza', () => {
  const text = cal(event('UID:v', 'SUMMARY:Viejo', 'DTSTART:20200101T100000Z', 'DTEND:20200101T110000Z'));
  assert.equal(parseCalendar(text, '2026-06-01', '2026-06-30').occurrences.length, 0);
  assert.throws(() => parseCalendar('<html>', '2026-06-01', '2026-06-30'));
});

test('las invitaciones que rechazó la cuenta propia no salen', () => {
  const guest = (status: string, who = 'yo@example.com') => `ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=${status};CN=x:mailto:${who}`;
  const text = cal(
    event('UID:no', 'SUMMARY:Rechazada', 'DTSTART:20260610T100000Z', 'DTEND:20260610T110000Z', guest('DECLINED')),
    event('UID:si', 'SUMMARY:Aceptada', 'DTSTART:20260610T120000Z', 'DTEND:20260610T130000Z', guest('ACCEPTED')),
    event('UID:otro', 'SUMMARY:Rechaza otro', 'DTSTART:20260610T140000Z', 'DTEND:20260610T150000Z', guest('DECLINED', 'otra@example.com'), guest('ACCEPTED')),
    event('UID:serie', 'SUMMARY:Serie', 'DTSTART:20260610T160000Z', 'DTEND:20260610T170000Z', 'RRULE:FREQ=DAILY;COUNT=3', guest('ACCEPTED')),
    event('UID:serie', 'SUMMARY:Serie', 'RECURRENCE-ID:20260611T160000Z', 'DTSTART:20260611T160000Z', 'DTEND:20260611T170000Z', guest('DECLINED')),
  );
  const titles = (self: string[]) =>
    parseCalendar(text, '2026-06-10', '2026-06-20', { selfAddresses: self })
      .occurrences.map((o) => `${o.title} ${o.day.slice(8)}`)
      .sort();

  assert.deepEqual(titles(['YO@example.com']), ['Aceptada 10', 'Rechaza otro 10', 'Serie 10', 'Serie 12']);
  // Sin saber cuál es la cuenta propia no se oculta nada.
  assert.equal(titles([]).length, 6);
});

test('la cuenta propia sale de la dirección o del nombre del calendario', () => {
  assert.deepEqual(
    addressesInFeedUrl('https://calendar.google.com/calendar/ical/yo%40example.com/private-abc/basic.ics'),
    ['yo@example.com'],
  );
  assert.deepEqual(addressesInFeedUrl('https://example.com/equipos/basket.ics'), []);
  const text = cal(
    event('UID:no', 'SUMMARY:Rechazada', 'DTSTART:20260610T100000Z', 'DTEND:20260610T110000Z', 'ATTENDEE;PARTSTAT=DECLINED:mailto:yo@example.com'),
  ).replace('X-WR-CALNAME:Prueba', 'X-WR-CALNAME:yo@example.com');
  assert.equal(parseCalendar(text, '2026-06-10', '2026-06-10').occurrences.length, 0);
});
