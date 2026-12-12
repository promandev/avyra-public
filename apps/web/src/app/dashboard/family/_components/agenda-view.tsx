'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { AgendaDay } from '@/lib/family-agenda-merge';
import { CATEGORY_EMOJI, type AgendaEntry } from '@/lib/family-types';
import { cancelOccurrence, removeEvent } from '../actions';
import { EventSheet, type EventFormValues } from './event-sheet';
import { capitalize, formatDay, formatTime } from './format';
import { card, Dot, ErrorText, ghostButton, primaryButton, useRunAction } from './ui';

export interface MemberOption {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
}

const ICON: Record<AgendaEntry['source'], string> = { event: '', birthday: '🎂', calendar: '📅', match: '⚽' };

export function AgendaView({
  days,
  events,
  members,
  today,
  tomorrow,
}: {
  days: AgendaDay[];
  events: EventFormValues[];
  members: MemberOption[];
  today: string;
  tomorrow: string;
}) {
  const t = useTranslations('family');
  const locale = useLocale();
  const [editing, setEditing] = useState<{ values?: EventFormValues; day?: string } | null>(null);
  const { run, pending, error } = useRunAction();
  const byId = new Map(members.map((m) => [m.id, m]));
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const close = () => setEditing(null);

  const dayTitle = (day: string) => {
    const date = capitalize(formatDay(locale, day, { weekday: 'long', day: 'numeric', month: 'long' }));
    if (day === today) return `${t('agenda.today')} · ${date}`;
    if (day === tomorrow) return `${t('agenda.tomorrow')} · ${date}`;
    return date;
  };

  const row = (entry: AgendaEntry) => {
    const owners = entry.memberIds.map((id) => byId.get(id)).filter((m): m is MemberOption => Boolean(m));
    const title =
      entry.source === 'birthday' ? t('agenda.birthdayOf', { name: entry.title, age: entry.age ?? 0 }) : entry.title;
    const time = entry.match?.postponed
      ? t('football.postponed')
      : entry.match?.timeTbc
        ? t('football.timeTbc')
        : entry.allDay || !entry.start
          ? t('agenda.allDay')
          : formatTime(locale, entry.start);
    const content = (
      <>
        <span className="tnum w-20 shrink-0 text-sm text-muted-foreground">{time}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium">
            <span aria-hidden className="mr-1.5">
              {entry.source === 'event' ? CATEGORY_EMOJI[entry.category ?? 'other'] : ICON[entry.source]}
            </span>
            {title}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {owners.length > 0 ? (
              owners.map((m) => (
                <span key={m.id} className="flex items-center gap-1">
                  <Dot color={m.color} />
                  {m.name}
                </span>
              ))
            ) : (
              <span className="flex items-center gap-1">
                <Dot color={entry.color} />
                {t('wholeFamily')}
              </span>
            )}
            {entry.location && <span>· {entry.location}</span>}
            {entry.source === 'calendar' && <span>· {t('agenda.external')}</span>}
          </span>
        </span>
      </>
    );
    const values = entry.source === 'event' ? eventsById.get(entry.sourceId) : undefined;
    return (
      <li key={entry.key}>
        {values ? (
          <button
            type="button"
            onClick={() => setEditing({ values, day: entry.startDay })}
            className="flex w-full gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-accent/60"
          >
            {content}
          </button>
        ) : (
          <div className="flex gap-3 px-2 py-2">{content}</div>
        )}
      </li>
    );
  };

  const current = editing?.values;
  return (
    <div className="space-y-4">
      <button type="button" onClick={() => setEditing({})} className={primaryButton}>
        <Plus className="size-4" />
        {t('agenda.newEvent')}
      </button>

      {days.length === 0 && <p className="text-sm text-muted-foreground">{t('agenda.empty')}</p>}
      {days.map(({ day, entries }) => (
        <section key={day} className={`${card} ${day === today ? 'border-primary/60' : ''}`}>
          <h2 className="mb-1 px-2 text-sm font-semibold">{dayTitle(day)}</h2>
          <ul>{entries.map(row)}</ul>
        </section>
      ))}

      {editing && (
        <EventSheet
          values={current}
          members={members}
          today={today}
          onClose={close}
          footer={
            current && (
              <div className="space-y-1">
                <ErrorText code={error} />
                {current.freq !== 'none' && editing.day && (
                  <button
                    type="button"
                    disabled={pending}
                    className={ghostButton}
                    onClick={() =>
                      run(
                        () => cancelOccurrence(current.id, editing.day!),
                        t('agenda.confirmCancelOccurrence', {
                          date: formatDay(locale, editing.day!, { day: 'numeric', month: 'long' }),
                        }),
                        close,
                      )
                    }
                  >
                    {t('agenda.cancelOccurrence')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  className={`${ghostButton} text-destructive hover:text-destructive`}
                  onClick={() => run(() => removeEvent(current.id), t('agenda.confirmDeleteEvent'), close)}
                >
                  <Trash2 className="size-4" />
                  {t('agenda.deleteEvent')}
                </button>
              </div>
            )
          }
        />
      )}
    </div>
  );
}
