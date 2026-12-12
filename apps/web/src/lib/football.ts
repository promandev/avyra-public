/**
 * Partidos a partir de los feeds ICS de fixtur.es: equipos predefinidos y
 * lectura del título («Local - Visitante [Copa] (2-1)»). Si un título no encaja
 * se enseña tal cual: mejor una línea rara que un partido que desaparece.
 */

import type { ExternalOccurrence } from './family-agenda-merge.ts';
import type { MatchInfo } from './family-types.ts';
import type { IcsOccurrence } from './ical-events.ts';
import { addDays, madridDate } from './madrid-time.ts';

export interface TeamPreset {
  id: string;
  name: string;
  url: string;
  color: string;
}

export const TEAM_PRESETS: readonly TeamPreset[] = [
  {
    id: 'atletico-madrid',
    name: 'Atlético de Madrid',
    url: 'https://ics.fixtur.es/v2/atletico-madrid.ics',
    color: '#CB3524',
  },
  { id: 'ca-osasuna', name: 'CA Osasuna', url: 'https://ics.fixtur.es/v2/ca-osasuna.ics', color: '#0A346F' },
];

export const findTeamPreset = (id: string): TeamPreset | undefined => TEAM_PRESETS.find((t) => t.id === id);

export const UPCOMING_DAYS = 30;
/** Cuánto se da por «en juego» un partido cuyo feed no trae hora de fin. */
const MATCH_LENGTH_MS = 2 * 60 * 60_000;

const SUMMARY = /^(⚠️?\s*Postponed:\s*)?(.+?) - (.+?)(?: \[([^\]]+)\])?(?: \((\d+)-(\d+)\))?$/u;

const COMPETITIONS: Record<string, string> = {
  CL: 'Champions',
  EL: 'Europa League',
  Conf: 'Conference',
  Copa: 'Copa',
};

export function parseMatchSummary(
  summary: string,
  calName: string,
): Omit<MatchInfo, 'venue' | 'timeTbc'> | null {
  const found = SUMMARY.exec(summary.trim());
  if (!found) return null;
  const [, postponed, rawHome, rawAway, tag, scoreHome, scoreAway] = found;
  const home = rawHome!.trim();
  const away = rawAway!.trim();
  const followed = calName.trim();
  // Sin saber cuál de los dos es el equipo seguido no se puede decir «en casa».
  if (home !== followed && away !== followed) return null;
  return {
    home,
    away,
    followedIsHome: home === followed,
    followedName: followed,
    competition: tag ? (COMPETITIONS[tag] ?? tag) : 'Liga',
    postponed: Boolean(postponed),
    scoreHome: scoreHome === undefined ? null : Number(scoreHome),
    scoreAway: scoreAway === undefined ? null : Number(scoreAway),
  };
}

export function toMatchOccurrence(
  occurrence: IcsOccurrence,
  calName: string | null,
  calendar: { id: string; color: string; memberId: string | null; name: string },
): ExternalOccurrence {
  const parsed = parseMatchSummary(occurrence.title, calName ?? calendar.name);
  return {
    calendarId: calendar.id,
    uid: occurrence.uid,
    kind: 'match',
    title: parsed ? `${parsed.home} - ${parsed.away}` : occurrence.title,
    allDay: occurrence.allDay,
    day: occurrence.day,
    endDay: occurrence.endDay,
    start: occurrence.start,
    end: occurrence.end,
    location: occurrence.location,
    color: calendar.color,
    memberId: calendar.memberId,
    match: parsed
      ? { ...parsed, venue: occurrence.location, timeTbc: occurrence.allDay }
      : undefined,
  };
}

/** Los partidos que faltan (o se están jugando) en los próximos 30 días, por orden. */
export function upcomingMatches(occurrences: ExternalOccurrence[], now: Date): ExternalOccurrence[] {
  const today = madridDate(now);
  const limit = addDays(today, UPCOMING_DAYS);
  const startOf = (o: ExternalOccurrence) => o.start?.getTime() ?? Date.parse(`${o.day}T00:00:00Z`);
  return occurrences
    .filter((o) => {
      if (o.kind !== 'match' || o.day > limit) return false;
      if (!o.start) return o.day >= today;
      const end = o.end && o.end > o.start ? o.end.getTime() : o.start.getTime() + MATCH_LENGTH_MS;
      return end > now.getTime();
    })
    .sort((a, b) => startOf(a) - startOf(b));
}
