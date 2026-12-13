'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { Frown, Meh, Pencil, Plus, Smile, Trash2, Trophy } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import {
  CHALLENGE_TITLE_MAX,
  FACES,
  GOAL_MAX,
  PRIZE_MAX,
  type ChildBoardData,
  type Face,
} from '@/lib/family-challenges-logic';
import { CHALLENGE_EMOJIS } from '@/lib/family-types';
import { markChallenge, removeChallenge, saveChallenge, saveReward } from '../actions';
import type { MemberOption } from './agenda-view';
import { formatDay, weekdayNames } from './format';
import { card, Chip, Dot, ErrorText, Field, FormSheet, ghostButton, Group, iconButton, inputClass, primaryButton, useRunAction } from './ui';

type Board = ChildBoardData<MemberOption>;
type Challenge = Board['challenges'][number];

/**
 * Las caritas del iPad: la misma boca y el mismo color, salvo el naranja, algo más
 * oscuro para que el contorno se distinga sobre fondo blanco.
 */
const FACE_STYLE: Record<Face, { Icon: typeof Smile; color: string; label: 'faceGreen' | 'faceOrange' | 'faceRed' }> = {
  green: { Icon: Smile, color: '#258a4d', label: 'faceGreen' },
  orange: { Icon: Meh, color: '#c96f00', label: 'faceOrange' },
  red: { Icon: Frown, color: '#d93a42', label: 'faceRed' },
};

const pill = (active: boolean) =>
  `flex min-h-9 items-center rounded-full border px-3 text-sm transition ${
    active ? 'border-primary bg-primary/15 font-medium' : 'border-border text-muted-foreground hover:text-foreground'
  }`;

export function ChallengesView({
  boards,
  days,
  today,
  previous,
}: {
  boards: Board[];
  days: string[];
  today: string;
  previous: boolean;
}) {
  const t = useTranslations('family');
  const [editing, setEditing] = useState<{ challenge?: Challenge; memberId: string } | null>(null);
  const [reward, setRewardFor] = useState<Board | null>(null);
  const { run, pending, error } = useRunAction();

  if (boards.length === 0) {
    return (
      <section className={card}>
        <p className="text-sm text-muted-foreground">{t('challenges.noChildren')}</p>
        <Link href={'/dashboard/family?tab=settings' as Route} className="mt-2 inline-block text-sm font-medium text-primary underline">
          {t('tabs.settings')}
        </Link>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t('challenges.week')} className="flex gap-2">
          <Link href={'/dashboard/family?tab=challenges&week=prev' as Route} className={pill(previous)}>
            {t('challenges.lastWeek')}
          </Link>
          <Link href={'/dashboard/family?tab=challenges' as Route} className={pill(!previous)}>
            {t('challenges.thisWeek')}
          </Link>
        </nav>
        <button type="button" onClick={() => setEditing({ memberId: boards[0]!.member.id })} className={primaryButton}>
          <Plus className="size-4" />
          {t('challenges.newChallenge')}
        </button>
      </div>
      <ErrorText code={error} />
      <p className="text-xs text-muted-foreground">{t('challenges.hint')}</p>

      <div className="grid gap-4 lg:grid-cols-2">
        {boards.map((board) => (
          <section key={board.member.id} className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <Dot color={board.member.color} />
                {board.member.emoji} {board.member.name}
              </h2>
              <button type="button" onClick={() => setRewardFor(board)} className={ghostButton}>
                <Trophy className="size-4" />
                {board.reward
                  ? t('challenges.progress', { done: board.greens, goal: board.reward.goal })
                  : t('challenges.addReward')}
              </button>
            </div>
            {board.reward && (
              <div className="mb-2 space-y-1">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-state-light"
                    style={{ width: `${Math.min(100, Math.round((board.greens / board.reward.goal) * 100))}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {board.greens >= board.reward.goal ? `${t('challenges.won')} ` : ''}
                  {board.reward.prize}
                </p>
              </div>
            )}

            {board.challenges.length === 0 && <p className="text-sm text-muted-foreground">{t('challenges.empty')}</p>}
            <ul className="divide-y divide-border">
              {board.challenges.map((challenge) => (
                <ChallengeRow
                  key={challenge.id}
                  challenge={challenge}
                  days={days}
                  today={today}
                  disabled={pending}
                  onMark={(day, level) => run(() => markChallenge(challenge.id, day, level))}
                  onEdit={() => setEditing({ challenge, memberId: board.member.id })}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {editing && (
        <ChallengeSheet
          challenge={editing.challenge}
          memberId={editing.memberId}
          members={boards.map((b) => b.member)}
          onClose={() => setEditing(null)}
          onDelete={
            editing.challenge &&
            (() =>
              run(
                () => removeChallenge(editing.challenge!.id),
                t('challenges.confirmDelete'),
                () => setEditing(null),
              ))
          }
        />
      )}

      {reward && (
        <FormSheet
          title={t('challenges.rewardTitle', { name: reward.member.name })}
          action={saveReward}
          onClose={() => setRewardFor(null)}
        >
          <input type="hidden" name="memberId" value={reward.member.id} />
          <Field label={t('challenges.goal')} hint={t('challenges.goalHint')}>
            <input type="number" name="goal" min={1} max={GOAL_MAX} inputMode="numeric" defaultValue={reward.reward?.goal ?? ''} className={inputClass} />
          </Field>
          <Field label={t('challenges.prize')} hint={t('challenges.prizeHint')}>
            <input name="prize" maxLength={PRIZE_MAX} defaultValue={reward.reward?.prize ?? ''} placeholder={t('challenges.prizePlaceholder')} className={inputClass} />
          </Field>
        </FormSheet>
      )}
    </div>
  );
}

/** Un reto y sus siete días. Tocar un día abre las tres caritas debajo. */
function ChallengeRow({
  challenge,
  days,
  today,
  disabled,
  onMark,
  onEdit,
}: {
  challenge: Challenge;
  days: string[];
  today: string;
  disabled: boolean;
  onMark: (day: string, level: Face | null) => void;
  onEdit: () => void;
}) {
  const t = useTranslations('family');
  const locale = useLocale();
  const [open, setOpen] = useState<string | null>(null);
  const openCell = challenge.cells.find((c) => c.day === open);

  return (
    <li className="py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-words text-sm font-medium">
          {challenge.emoji} {challenge.title}
        </span>
        <button type="button" onClick={onEdit} className={iconButton} aria-label={t('challenges.editChallenge')}>
          <Pencil className="size-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const cell = challenge.cells.find((c) => c.day === day)!;
          const style = cell.face ? FACE_STYLE[cell.face] : null;
          const locked = !cell.due || day > today;
          const name = formatDay(locale, day, { weekday: 'long', day: 'numeric' });
          return (
            <button
              key={day}
              type="button"
              disabled={locked || disabled}
              aria-expanded={open === day}
              aria-label={`${name}: ${style ? t(`challenges.${style.label}`) : cell.due ? t('challenges.unmarked') : t('challenges.notDue')}`}
              onClick={() => setOpen(open === day ? null : day)}
              className={`flex min-h-14 flex-col items-center gap-1 rounded-lg py-1 text-xs text-muted-foreground transition enabled:hover:bg-accent/60 ${
                day === today ? 'bg-accent/50' : ''
              } ${open === day ? 'ring-2 ring-primary/50' : ''}`}
            >
              <span aria-hidden>{formatDay(locale, day, { weekday: 'narrow' })}</span>
              {style ? (
                <style.Icon aria-hidden className="size-6 rounded-full text-white" style={{ background: style.color }} />
              ) : cell.due ? (
                <span aria-hidden className={`size-6 rounded-full border-2 border-dashed border-muted-foreground/50 ${day > today ? 'opacity-40' : ''}`} />
              ) : (
                <span aria-hidden className="mt-2.5 size-1 rounded-full bg-muted-foreground/40" />
              )}
            </button>
          );
        })}
      </div>

      {openCell && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {FACES.map((level) => {
            const style = FACE_STYLE[level];
            const on = openCell.face === level;
            return (
              <button
                key={level}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                onClick={() => {
                  onMark(openCell.day, on ? null : level);
                  setOpen(null);
                }}
                className="flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm transition hover:bg-accent/60"
                style={{ borderColor: style.color, background: on ? style.color : undefined, color: on ? '#fff' : undefined }}
              >
                <style.Icon aria-hidden className="size-5" style={{ color: on ? '#fff' : style.color }} />
                {t(`challenges.${style.label}`)}
              </button>
            );
          })}
        </div>
      )}
    </li>
  );
}

function ChallengeSheet({
  challenge,
  memberId,
  members,
  onClose,
  onDelete,
}: {
  challenge?: Challenge;
  memberId: string;
  members: MemberOption[];
  onClose: () => void;
  onDelete?: () => void;
}) {
  const t = useTranslations('family');
  const tc = useTranslations('common');
  const locale = useLocale();

  return (
    <FormSheet
      title={challenge ? t('challenges.editChallenge') : t('challenges.newChallenge')}
      action={saveChallenge}
      onClose={onClose}
      footer={
        onDelete && (
          <button type="button" onClick={onDelete} className={`${ghostButton} text-destructive hover:text-destructive`}>
            <Trash2 className="size-4" />
            {tc('delete')}
          </button>
        )
      }
    >
      {challenge && <input type="hidden" name="id" value={challenge.id} />}
      <Field label={t('challenges.title')}>
        <input
          name="title"
          required
          maxLength={CHALLENGE_TITLE_MAX}
          defaultValue={challenge?.title}
          placeholder={t('challenges.titlePlaceholder')}
          className={inputClass}
        />
      </Field>
      <Group label={t('challenges.child')}>
        {members.map((m) => (
          <Chip key={m.id} type="radio" name="memberId" value={m.id} defaultChecked={m.id === memberId}>
            <Dot color={m.color} />
            {m.name}
          </Chip>
        ))}
      </Group>
      <Group label={t('challenges.emoji')}>
        {['', ...CHALLENGE_EMOJIS].map((emoji) => (
          <Chip key={emoji || 'none'} type="radio" name="emoji" value={emoji} defaultChecked={(challenge?.emoji ?? '') === emoji}>
            {emoji || '—'}
          </Chip>
        ))}
      </Group>
      <Group label={t('challenges.days')}>
        {weekdayNames(locale).map((name, i) => (
          <Chip key={name} type="checkbox" name="weekdays" value={String(i)} defaultChecked={challenge ? challenge.weekdays.includes(i) : true}>
            {name}
          </Chip>
        ))}
      </Group>
    </FormSheet>
  );
}
