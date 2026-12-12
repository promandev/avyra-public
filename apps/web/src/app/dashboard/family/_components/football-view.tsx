import { getLocale, getTranslations } from 'next-intl/server';

import type { AgendaEntry, MatchInfo } from '@/lib/family-types';
import { capitalize, formatDay, formatTime } from './format';
import { card } from './styles';

export interface FollowedTeam {
  id: string;
  name: string;
  color: string;
  error: string | null;
}

export async function FootballView({
  teams,
  matches,
  today,
}: {
  teams: FollowedTeam[];
  matches: AgendaEntry[];
  today: string;
}) {
  const [t, locale] = await Promise.all([getTranslations('family'), getLocale()]);

  if (teams.length === 0) {
    return (
      <div className={card}>
        <p className="text-sm font-medium">{t('football.empty')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('football.emptyHint')}</p>
      </div>
    );
  }

  const when = (entry: AgendaEntry, match: MatchInfo) =>
    match.postponed
      ? t('football.postponed')
      : match.timeTbc || !entry.start
        ? t('football.timeTbc')
        : formatTime(locale, entry.start);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {teams.map((team) => {
        const upcoming = matches.filter((m) => m.sourceId === team.id);
        return (
          <section key={team.id} className={card}>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: team.color }} />
              {team.name}
            </h2>
            {team.error && (
              <p className="mb-2 rounded-md bg-state-light/15 px-3 py-2 text-xs">
                {t(`errors.${team.error}` as Parameters<typeof t>[0])}
              </p>
            )}
            {upcoming.length === 0 && <p className="text-sm text-muted-foreground">{t('football.noUpcoming')}</p>}
            <ul className="space-y-1">
              {upcoming.map((entry) => {
                const match = entry.match;
                const isToday = entry.day === today;
                const date = capitalize(formatDay(locale, entry.day, { weekday: 'short', day: 'numeric', month: 'short' }));
                return (
                  <li key={entry.key} className={`rounded-lg px-3 py-2 ${isToday ? 'bg-primary/10 ring-1 ring-primary/40' : ''}`}>
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                      <span className="tnum">
                        {isToday ? `${t('football.today')} · ` : ''}
                        {date}
                        {match ? ` · ${when(entry, match)}` : ''}
                      </span>
                      {match && <span>{match.competition}</span>}
                    </p>
                    <p className="break-words text-sm font-medium">
                      {entry.title}
                      {match && match.scoreHome !== null && ` (${match.scoreHome}-${match.scoreAway})`}
                    </p>
                    {match && (
                      <p className="text-xs text-muted-foreground">
                        {match.followedIsHome ? t('football.home') : t('football.away')}
                        {match.venue ? ` · ${match.venue}` : ''}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
