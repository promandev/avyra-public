import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMatchSummary, TEAM_PRESETS, toMatchOccurrence, upcomingMatches } from './football.ts';
import { parseCalendar } from './ical-events.ts';

const ATM = 'Atlético Madrid';

// Títulos copiados de los feeds de fixtur.es el 2026-12-12.
test('títulos reales: liga, copa, Champions, marcador y sin marcador', () => {
  assert.deepEqual(parseMatchSummary('Atlético Madrid - Levante (2-1)', ATM), {
    home: ATM, away: 'Levante', followedIsHome: true, followedName: ATM, competition: 'Liga',
    postponed: false, scoreHome: 2, scoreAway: 1,
  });
  assert.equal(parseMatchSummary('CyD Leonesa - Atlético Madrid [Copa] (2-1)', ATM)!.competition, 'Copa');
  assert.equal(parseMatchSummary('Atlético Madrid - Liverpool [CL] (1-0)', ATM)!.competition, 'Champions');
  const away = parseMatchSummary('Real Madrid - CA Osasuna', 'CA Osasuna')!;
  assert.deepEqual([away.followedIsHome, away.scoreHome, away.home], [false, null, 'Real Madrid']);
});

test('aplazado, competición desconocida y lo que no encaja', () => {
  assert.equal(parseMatchSummary('⚠ Postponed: Atlético Madrid - Valencia', ATM)!.postponed, true);
  assert.equal(parseMatchSummary('Atlético Madrid - Valencia [Supercopa]', ATM)!.competition, 'Supercopa');
  assert.equal(parseMatchSummary('Sorteo de Champions', ATM), null);
  assert.equal(parseMatchSummary('Sevilla - Valencia', ATM), null);
});

const calendar = { id: 'c1', color: '#CB3524', memberId: null, name: ATM };
const ics = (events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', `X-WR-CALNAME:${ATM}`, ...events, 'END:VCALENDAR'].join('\r\n');
const match = (uid: string, summary: string, ...when: string[]) =>
  ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${summary}`, ...when, 'LOCATION:Estadio', 'END:VEVENT'].join('\r\n');

test('próximos 30 días: cuenta el que se está jugando y el que no tiene hora', () => {
  const { occurrences, calName } = parseCalendar(
    ics([
      match('pasado', 'Atlético Madrid - Levante (1-0)', 'DTSTART:20261201T200000Z', 'DTEND:20261201T214500Z'),
      match('jugando', 'Atlético Madrid - Valencia', 'DTSTART:20261212T150000Z', 'DTEND:20261212T164500Z'),
      match('sinhora', 'Sevilla - Atlético Madrid', 'DTSTART;VALUE=DATE:20261220'),
      match('lejos', 'Atlético Madrid - Betis', 'DTSTART:20270301T200000Z', 'DTEND:20270301T214500Z'),
      match('raro', 'Amistoso', 'DTSTART:20261215T200000Z', 'DTEND:20261215T214500Z'),
    ]),
    '2026-12-01',
    '2027-03-31',
  );
  const found = upcomingMatches(
    occurrences.map((o) => toMatchOccurrence(o, calName, calendar)),
    new Date('2026-12-12T16:00:00Z'),
  );
  assert.deepEqual(found.map((o) => o.uid), ['jugando', 'raro', 'sinhora']);
  assert.equal(found[1]!.title, 'Amistoso');
  assert.equal(found[1]!.match, undefined);
  assert.equal(found[2]!.match!.timeTbc, true);
  assert.equal(found[0]!.match!.venue, 'Estadio');
});

test('los equipos predefinidos son HTTPS', () => {
  for (const team of TEAM_PRESETS) assert.match(team.url, /^https:\/\/ics\.fixtur\.es\//);
});
