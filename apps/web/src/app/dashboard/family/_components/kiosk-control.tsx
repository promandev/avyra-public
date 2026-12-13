'use client';

/** Control remoto y estado de una pantalla con la app nativa. */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, RotateCw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { KioskControlView } from '@/lib/kiosk-control';
import type { KioskControlPatch } from '@/lib/kiosk/control-logic';
import { updateKioskControl } from '../actions';
import { formatStamp, formatTime } from './format';
import { chipClass, ErrorText, Field, Group, ghostButton, inputClass, useRunAction } from './ui';

const REFRESH_MS = 10_000;

const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const toMinutes = (value: string): number | null => {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export function KioskControlPanel({ id, view }: { id: string; view: KioskControlView }) {
  const t = useTranslations('family.settings.control');
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useRunAction();
  const { control, status, statusAt, online } = view;
  const set = (patch: KioskControlPatch) => run(() => updateKioskControl(id, patch));

  // Con el panel abierto se refresca el estado que informa el iPad.
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, router]);

  const summary = !statusAt
    ? t('neverConnected')
    : online && status
      ? [
          t('connected'),
          t('battery', { level: status.battery }),
          status.screen === 'on' ? t('screenOn') : t('screenOff'),
        ].join(' · ')
      : t('disconnected', { date: formatStamp(locale, statusAt) });

  const choice = <T extends string>(current: T, value: T, label: string, patch: KioskControlPatch) => (
    <button
      key={value}
      type="button"
      aria-pressed={current === value}
      disabled={pending}
      onClick={() => set(patch)}
      className={`${chipClass} ${current === value ? 'border-primary bg-primary/15' : ''}`}
    >
      {label}
    </button>
  );

  const brightness = (key: 'dayBrightness' | 'nightBrightness', min: number) => (
    <Field label={`${t(key)} · ${control[key]} %`}>
      <input
        // La clave hace que un cambio hecho desde otro móvil mueva el control.
        key={control[key]}
        type="range"
        min={min}
        max={100}
        defaultValue={control[key]}
        className="w-full accent-primary"
        onPointerUp={(e) => set({ [key]: Number(e.currentTarget.value) })}
        onKeyUp={(e) => set({ [key]: Number(e.currentTarget.value) })}
      />
    </Field>
  );

  const time = (key: 'offStart' | 'offEnd') => (
    <Field label={t(key)}>
      <input
        key={control[key]}
        type="time"
        defaultValue={toTime(control[key])}
        className={inputClass}
        onBlur={(e) => {
          const minutes = toMinutes(e.currentTarget.value);
          if (minutes !== null && minutes !== control[key]) set({ [key]: minutes });
        }}
      />
    </Field>
  );

  return (
    <div className="w-full pb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`${ghostButton} w-full justify-between px-2`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
          <span className="truncate text-xs">{summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs">
          {t('control')}
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </span>
      </button>

      {open && (
        <div className="space-y-4 rounded-lg border border-border p-3">
          <ErrorText code={error} />

          {status && (
            <p className="text-xs text-muted-foreground">
              {[
                t('battery', { level: status.battery }),
                status.external ? (status.charging ? t('charging') : t('plugged')) : t('unplugged'),
                status.temperature === null ? null : t('temperature', { degrees: Math.round(status.temperature) }),
                status.chargeControl === 'ok' ? null : t(`chargeControl.${status.chargeControl}`),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}

          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">{t('away')}</span>
              <span className="block text-xs text-muted-foreground">{t('awayHint')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={control.away}
              disabled={pending}
              onChange={(e) => set({ away: e.target.checked })}
              className="size-5 accent-primary"
            />
          </label>

          <Group
            label={t('screen')}
            hint={
              control.overrideUntil > 0
                ? t('overrideHint', { time: formatTime(locale, new Date(control.overrideUntil * 1000)) })
                : undefined
            }
          >
            {(['auto', 'on', 'off'] as const).map((value) =>
              choice(control.screenOverride, value, t(`override.${value}`), { screenOverride: value }),
            )}
          </Group>

          {brightness('dayBrightness', 5)}
          {brightness('nightBrightness', 1)}

          <div>
            <div className="grid grid-cols-2 gap-3">
              {time('offStart')}
              {time('offEnd')}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('scheduleHint')}</p>
          </div>

          <label className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">{t('wakeOnTouch')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={control.wakeOnTouch}
              disabled={pending}
              onChange={(e) => set({ wakeOnTouch: e.target.checked })}
              className="size-5 accent-primary"
            />
          </label>

          <Group label={t('batteryMode')} hint={t(`batteryHint.${control.chargeMode}`)}>
            {(['auto', 'full'] as const).map((value) =>
              choice(control.chargeMode, value, t(`charge.${value}`), { chargeMode: value }),
            )}
          </Group>

          <button type="button" disabled={pending} onClick={() => set({ reload: true })} className={ghostButton}>
            <RotateCw className="size-4" />
            {t('reload')}
          </button>
        </div>
      )}
    </div>
  );
}
