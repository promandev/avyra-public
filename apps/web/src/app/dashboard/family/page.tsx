import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { getFamilyAccess } from '@/lib/family-access';
import { getAgenda } from '@/lib/family-agenda';
import { filterAgendaByMember, groupByDay } from '@/lib/family-agenda-merge';
import { getUpcomingMatches, listFamilyCalendars } from '@/lib/family-calendars';
import { getChallengeWeek } from '@/lib/family-challenges';
import { childBoards, weekDays, weekStart } from '@/lib/family-challenges-logic';
import { listFamilyEvents } from '@/lib/family-events';
import { listFamilyMembers, listLinkableUsers } from '@/lib/family-members';
import { listFamilyNotes } from '@/lib/family-notes';
import { parseRepeat } from '@/lib/family-recurrence';
import { getTasksForDay, listActiveTasks } from '@/lib/family-tasks';
import { TEAM_PRESETS } from '@/lib/football';
import { listKioskDevices } from '@/lib/kiosk-auth';
import { listKioskControls } from '@/lib/kiosk-control';
import { addDays, madridDate, madridWallClock } from '@/lib/madrid-time';

import { PageHeader } from '../_components/page-header';
import { AgendaView } from './_components/agenda-view';
import { ChallengesView } from './_components/challenges-view';
import type { EventFormValues } from './_components/event-sheet';
import { FootballView } from './_components/football-view';
import { NotesView } from './_components/notes-view';
import { SettingsView } from './_components/settings-view';
import { TasksView } from './_components/tasks-view';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('family');
  return { title: t('title') };
}

const TABS = ['agenda', 'tasks', 'challenges', 'notes', 'football', 'settings'] as const;
type Tab = (typeof TABS)[number];
const AGENDA_DAYS = 60;

const pill = (active: boolean) =>
  `flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition sm:px-4 ${
    active ? 'border-primary bg-primary/15 font-medium' : 'border-border text-muted-foreground hover:text-foreground'
  }`;

const hhmm = (w: { hour: number; minute: number }) =>
  `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;

/** Un evento guardado, en los valores que entiende el formulario (hora de Madrid). */
function toFormValues(e: Awaited<ReturnType<typeof listFamilyEvents>>[number]): EventFormValues {
  const repeat = parseRepeat(e.rrule);
  const start = !e.allDay && e.startsAt ? madridWallClock(e.startsAt) : null;
  const end = !e.allDay && e.endsAt ? madridWallClock(e.endsAt) : null;
  const startDate = start?.day ?? e.startDate ?? '';
  const endDate = end?.day ?? e.endDate ?? '';
  return {
    id: e.id,
    title: e.title,
    category: e.category,
    memberIds: e.memberIds,
    allDay: e.allDay,
    startDate,
    // Vacío = el mismo día: así, al mover el inicio, el fin no se queda atrás.
    endDate: endDate === startDate ? '' : endDate,
    startTime: start ? hhmm(start) : '',
    endTime: end ? hhmm(end) : '',
    location: e.location ?? '',
    notes: e.notes ?? '',
    freq: repeat?.freq ?? 'none',
    weekdays: repeat?.freq === 'weekly' ? repeat.weekdays : [],
    until: repeat?.until ?? '',
    remindMinutes: e.remindMinutes,
  };
}

export default async function FamilyPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; member?: string; week?: string }>;
}) {
  const access = await getFamilyAccess();
  if (!access) notFound();
  const { householdId, canManage } = access;
  const params = await searchParams;
  const tab: Tab = TABS.find((x) => x === params.tab) ?? 'agenda';
  const [t, members] = await Promise.all([getTranslations('family'), listFamilyMembers(householdId)]);
  const today = madridDate();
  const memberOptions = members.map((m) => ({ id: m.id, name: m.name, color: m.color, emoji: m.emoji }));

  async function content() {
    if (tab === 'tasks') {
      const [groups, tasks] = await Promise.all([
        getTasksForDay(householdId, today, members.map((m) => m.id)),
        listActiveTasks(householdId, today),
      ]);
      const all = tasks.map((x) => ({
        id: x.id,
        title: x.title,
        emoji: x.emoji,
        memberId: x.memberId,
        schedule: x.schedule,
        weekdays: x.weekdays,
        dueDate: x.dueDate,
      }));
      return <TasksView today={groups} all={all} members={memberOptions} />;
    }

    if (tab === 'challenges') {
      const previous = params.week === 'prev';
      const monday = addDays(weekStart(today), previous ? -7 : 0);
      const boards = childBoards(members, await getChallengeWeek(householdId, monday), monday);
      return (
        <ChallengesView
          boards={boards.map((b) => ({
            ...b,
            member: { id: b.member.id, name: b.member.name, color: b.member.color, emoji: b.member.emoji },
          }))}
          days={weekDays(monday)}
          today={today}
          previous={previous}
        />
      );
    }

    if (tab === 'notes') {
      const notes = await listFamilyNotes(householdId);
      return (
        <NotesView
          notes={notes.map((n) => ({ id: n.id, body: n.body, color: n.color, pinned: n.pinned, authorName: n.authorName }))}
        />
      );
    }

    if (tab === 'football') {
      const [calendars, matches] = await Promise.all([
        listFamilyCalendars(householdId),
        getUpcomingMatches(householdId),
      ]);
      const teams = calendars
        .filter((c) => c.kind === 'football' && c.enabled)
        .map((c) => ({ id: c.id, name: c.name, color: c.color, error: c.lastError }));
      return <FootballView teams={teams} matches={matches} today={today} />;
    }

    if (tab === 'settings') {
      // Quien no administra ni siquiera recibe calendarios ni pantallas.
      const [users, admin] = await Promise.all([
        listLinkableUsers(householdId),
        canManage
          ? Promise.all([listFamilyCalendars(householdId), listKioskDevices(householdId)]).then(
              async ([calendars, kiosks]) => ({
                calendars,
                kiosks,
                controls: await listKioskControls(kiosks.filter((k) => !k.revokedAt).map((k) => k.id)),
                presets: TEAM_PRESETS.map((p) => ({ id: p.id, name: p.name, color: p.color })),
              }),
            )
          : null,
      ]);
      return (
        <SettingsView
          members={members.map((m) => ({
            id: m.id,
            name: m.name,
            kind: m.kind,
            color: m.color,
            emoji: m.emoji,
            birthDate: m.birthDate,
            userId: m.userId,
          }))}
          users={users}
          admin={admin}
        />
      );
    }

    const selected = members.find((m) => m.id === params.member)?.id;
    const [all, events] = await Promise.all([
      getAgenda(householdId, today, addDays(today, AGENDA_DAYS - 1)),
      listFamilyEvents(householdId),
    ]);
    const entries = selected ? filterAgendaByMember(all, selected) : all;
    const shown = new Set(entries.filter((e) => e.source === 'event').map((e) => e.sourceId));
    return (
      <>
        {members.length > 0 && (
          <nav aria-label={t('event.who')} className="mb-4 flex flex-wrap gap-2">
            <Link href={'/dashboard/family?tab=agenda' as Route} className={pill(!selected)}>
              {t('agenda.filterAll')}
            </Link>
            {members.map((m) => (
              <Link
                key={m.id}
                href={`/dashboard/family?tab=agenda&member=${m.id}` as Route}
                className={pill(selected === m.id)}
              >
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: m.color }} />
                {m.name}
              </Link>
            ))}
          </nav>
        )}
        <AgendaView
          days={groupByDay(entries)}
          events={events.filter((e) => shown.has(e.id)).map(toFormValues)}
          members={memberOptions}
          today={today}
          tomorrow={addDays(today, 1)}
        />
      </>
    );
  }

  return (
    <div className="container py-10">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <nav aria-label={t('title')} className="mb-4 flex flex-wrap gap-2">
        {TABS.map((x) => (
          <Link
            key={x}
            href={`/dashboard/family?tab=${x}` as Route}
            aria-current={x === tab ? 'page' : undefined}
            className={pill(x === tab)}
          >
            {t(`tabs.${x}`)}
          </Link>
        ))}
      </nav>

      {await content()}
    </div>
  );
}
