'use client';

import { useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { TaskGroup, TaskRow } from '@/lib/family-tasks-logic';
import { TASK_EMOJIS, type TaskSchedule } from '@/lib/family-types';
import { removeTask, saveTask, toggleTask } from '../actions';
import type { MemberOption } from './agenda-view';
import { formatDay, weekdayNames } from './format';
import { card, Chip, Dot, ErrorText, Field, FormSheet, ghostButton, Group, iconButton, inputClass, primaryButton, useRunAction } from './ui';

export function TasksView({ today, all, members }: { today: TaskGroup[]; all: TaskRow[]; members: MemberOption[] }) {
  const t = useTranslations('family');
  const locale = useLocale();
  const [editing, setEditing] = useState<{ task?: TaskRow } | null>(null);
  const { run, pending, error } = useRunAction();
  const byId = new Map(members.map((m) => [m.id, m]));
  const days = weekdayNames(locale);
  const close = () => setEditing(null);

  const when = (task: TaskRow) => {
    if (task.schedule === 'daily') return t('tasks.daily');
    if (task.schedule === 'weekly') return task.weekdays.map((d) => days[d]).join(', ');
    return task.dueDate
      ? t('tasks.dueOn', { date: formatDay(locale, task.dueDate, { day: 'numeric', month: 'short' }) })
      : t('tasks.once');
  };

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => setEditing({})} className={primaryButton}>
        <Plus className="size-4" />
        {t('tasks.newTask')}
      </button>
      <ErrorText code={error} />

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold">{t('tasks.todayTitle')}</h2>
        {today.length === 0 && <p className="text-sm text-muted-foreground">{t('tasks.emptyToday')}</p>}
        <div className="grid gap-4 md:grid-cols-2">
          {today.map((group) => {
            const m = group.memberId ? byId.get(group.memberId) : undefined;
            return (
              <div key={group.memberId ?? 'anyone'}>
                <h3 className="mb-1 flex items-center gap-2 text-sm font-medium">
                  {m ? (
                    <>
                      <Dot color={m.color} />
                      {m.emoji} {m.name}
                    </>
                  ) : (
                    t('anyone')
                  )}
                </h3>
                <ul>
                  {group.items.map(({ task, done, overdue }) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        aria-pressed={done}
                        disabled={pending}
                        onClick={() => run(() => toggleTask(task.id, !done))}
                        className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 text-left text-sm transition hover:bg-accent/60"
                      >
                        <span className={`flex size-6 shrink-0 items-center justify-center rounded-md border-2 ${done ? 'border-state-live bg-state-live text-white' : 'border-muted-foreground/50'}`}>
                          {done && <Check className="size-4" />}
                        </span>
                        <span className={`min-w-0 flex-1 break-words ${done ? 'text-muted-foreground line-through' : ''}`}>
                          {task.emoji} {task.title}
                        </span>
                        {overdue && <span className="shrink-0 text-xs text-state-heat-fg">{t('tasks.overdue')}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold">{t('tasks.allTitle')}</h2>
        {all.length === 0 && <p className="text-sm text-muted-foreground">{t('tasks.empty')}</p>}
        <ul className="divide-y divide-border">
          {all.map((task) => {
            const m = task.memberId ? byId.get(task.memberId) : undefined;
            return (
              <li key={task.id} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm">
                    {task.emoji} {task.title}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {m && <Dot color={m.color} />}
                    {m?.name ?? t('anyone')} · {when(task)}
                  </span>
                </span>
                <button type="button" onClick={() => setEditing({ task })} className={iconButton} aria-label={t('tasks.editTask')}>
                  <Pencil className="size-4" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {editing && (
        <TaskSheet
          task={editing.task}
          members={members}
          onClose={close}
          onDelete={
            editing.task &&
            (() => run(() => removeTask(editing.task!.id), t('tasks.confirmDelete'), close))
          }
        />
      )}
    </div>
  );
}

function TaskSheet({
  task,
  members,
  onClose,
  onDelete,
}: {
  task?: TaskRow;
  members: MemberOption[];
  onClose: () => void;
  onDelete?: () => void;
}) {
  const t = useTranslations('family');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [schedule, setSchedule] = useState<TaskSchedule>(task?.schedule ?? 'once');

  return (
    <FormSheet
      title={task ? t('tasks.editTask') : t('tasks.newTask')}
      action={saveTask}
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
      {task && <input type="hidden" name="id" value={task.id} />}
      <Field label={t('tasks.title')}>
        <input name="title" required maxLength={80} defaultValue={task?.title} placeholder={t('tasks.titlePlaceholder')} className={inputClass} />
      </Field>
      <Group label={t('tasks.emoji')}>
        {['', ...TASK_EMOJIS].map((emoji) => (
          <Chip key={emoji || 'none'} type="radio" name="emoji" value={emoji} defaultChecked={(task?.emoji ?? '') === emoji}>
            {emoji || '—'}
          </Chip>
        ))}
      </Group>
      <Field label={t('tasks.assignee')}>
        <select name="memberId" defaultValue={task?.memberId ?? ''} className={inputClass}>
          <option value="">{t('anyone')}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Group label={t('tasks.schedule')}>
        {(['once', 'daily', 'weekly'] as const).map((value) => (
          <Chip key={value} type="radio" name="schedule" value={value} defaultChecked={schedule === value} onChange={() => setSchedule(value)}>
            {t(`tasks.${value}`)}
          </Chip>
        ))}
      </Group>
      {schedule === 'weekly' && (
        <Group label={t('event.weekdays')}>
          {weekdayNames(locale).map((name, i) => (
            <Chip key={name} type="checkbox" name="weekdays" value={String(i)} defaultChecked={task?.weekdays.includes(i)}>
              {name}
            </Chip>
          ))}
        </Group>
      )}
      {schedule === 'once' && (
        <Field label={t('tasks.due')}>
          <input type="date" name="dueDate" defaultValue={task?.dueDate ?? ''} className={inputClass} />
        </Field>
      )}
    </FormSheet>
  );
}
