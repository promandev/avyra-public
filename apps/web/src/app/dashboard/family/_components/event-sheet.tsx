'use client';

import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';

import { CATEGORY_EMOJI, EVENT_CATEGORIES, REMIND_OPTIONS, type EventCategory } from '@/lib/family-types';
import { saveEvent } from '../actions';
import type { MemberOption } from './agenda-view';
import { weekdayNames } from './format';
import { Chip, Dot, Field, FormSheet, Group, inputClass } from './ui';

export interface EventFormValues {
  id: string;
  title: string;
  category: EventCategory;
  memberIds: string[];
  allDay: boolean;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  location: string;
  notes: string;
  freq: 'none' | 'weekly' | 'monthly' | 'yearly';
  weekdays: number[];
  until: string;
  remindMinutes: number | null;
}

export function EventSheet({
  values,
  members,
  today,
  onClose,
  footer,
}: {
  values?: EventFormValues;
  members: MemberOption[];
  today: string;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const t = useTranslations('family');
  const locale = useLocale();
  const [allDay, setAllDay] = useState(values?.allDay ?? false);
  const [freq, setFreq] = useState(values?.freq ?? 'none');

  return (
    <FormSheet
      title={values ? t('agenda.editEvent') : t('agenda.newEvent')}
      action={saveEvent}
      onClose={onClose}
      footer={footer}
    >
      {values && <input type="hidden" name="id" value={values.id} />}
      {values && values.freq !== 'none' && <p className="text-xs text-muted-foreground">{t('agenda.seriesHint')}</p>}

      <Field label={t('event.title')}>
        <input name="title" required maxLength={120} defaultValue={values?.title} placeholder={t('event.titlePlaceholder')} className={inputClass} />
      </Field>

      <Group label={t('event.category')}>
        {EVENT_CATEGORIES.map((category) => (
          <Chip key={category} type="radio" name="category" value={category} defaultChecked={(values?.category ?? 'event') === category}>
            <span aria-hidden>{CATEGORY_EMOJI[category]}</span>
            {t(`categories.${category}`)}
          </Chip>
        ))}
      </Group>

      {members.length > 0 && (
        <Group label={t('event.who')} hint={t('event.whoHint')}>
          {members.map((m) => (
            <Chip key={m.id} type="checkbox" name="memberIds" value={m.id} defaultChecked={values?.memberIds.includes(m.id)}>
              <Dot color={m.color} />
              {m.name}
            </Chip>
          ))}
        </Group>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="allDay" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-4 accent-primary" />
        {t('event.allDay')}
      </label>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('event.date')}>
          <input type="date" name="startDate" required defaultValue={values?.startDate ?? today} className={inputClass} />
        </Field>
        <Field label={t('event.endDate')}>
          <input type="date" name="endDate" defaultValue={values?.endDate} className={inputClass} />
        </Field>
        {!allDay && (
          <>
            <Field label={t('event.startTime')}>
              <input type="time" name="startTime" required defaultValue={values?.startTime} className={inputClass} />
            </Field>
            <Field label={t('event.endTime')}>
              <input type="time" name="endTime" defaultValue={values?.endTime} className={inputClass} />
            </Field>
          </>
        )}
      </div>

      <Field label={t('event.repeat')}>
        <select name="freq" value={freq} onChange={(e) => setFreq(e.target.value as EventFormValues['freq'])} className={inputClass}>
          <option value="none">{t('event.repeatNone')}</option>
          <option value="weekly">{t('event.repeatWeekly')}</option>
          <option value="monthly">{t('event.repeatMonthly')}</option>
          <option value="yearly">{t('event.repeatYearly')}</option>
        </select>
      </Field>

      {freq === 'weekly' && (
        <Group label={t('event.weekdays')}>
          {weekdayNames(locale).map((name, i) => (
            <Chip key={name} type="checkbox" name="weekdays" value={String(i)} defaultChecked={values?.weekdays.includes(i)}>
              {name}
            </Chip>
          ))}
        </Group>
      )}
      {freq !== 'none' && (
        <Field label={t('event.until')}>
          <input type="date" name="until" defaultValue={values?.until} className={inputClass} />
        </Field>
      )}

      {!allDay && (
        <Field label={t('event.reminder')}>
          <select name="remindMinutes" defaultValue={values?.remindMinutes ?? ''} className={inputClass}>
            <option value="">{t('event.reminderNone')}</option>
            {REMIND_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {t(`event.reminder${minutes}`)}
              </option>
            ))}
          </select>
        </Field>
      )}

      <Field label={t('event.location')}>
        <input name="location" maxLength={120} defaultValue={values?.location} className={inputClass} />
      </Field>
      <Field label={t('event.notes')}>
        <textarea name="notes" maxLength={1000} rows={2} defaultValue={values?.notes} className={inputClass} />
      </Field>
    </FormSheet>
  );
}
