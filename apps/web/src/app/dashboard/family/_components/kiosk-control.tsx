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
import { ErrorText, ghostButton, inputClass, Switch, useRunAction } from './ui';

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

  /** Opciones excluyentes, repartidas a lo ancho. */
  const choices = <T extends string>(
    label: string,
    current: T,
    options: readonly T[],
    text: (value: T) => string,
    patch: (value: T) => KioskControlPatch,
    hint?: string,
  ) => (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1">
        {options.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={current === value}
            disabled={pending}
            onClick={() => set(patch(value))}
            className={`min-h-9 rounded-md px-1 text-xs min-[360px]:text-sm leading-tight transition disabled:opacity-60 ${
              current === value ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {text(value)}
          </button>
        ))}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );

  const brightness = (key: 'dayBrightness' | 'nightBrightness', min: number) => (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3 text-sm font-medium">
        {t(key)}
        <span className="shrink-0 tabular-nums text-muted-foreground">{control[key]} %</span>
      </span>
      <input
        // La clave hace que un cambio hecho desde otro móvil mueva el control.
        key={control[key]}
        type="range"
        min={min}
        max={100}
        defaultValue={control[key]}
        className="h-9 w-full accent-primary"
        onPointerUp={(e) => set({ [key]: Number(e.currentTarget.value) })}
        onKeyUp={(e) => set({ [key]: Number(e.currentTarget.value) })}
      />
    </label>
  );

  // Una fila por hora: en iOS el campo de hora no encoge y en dos columnas se salía.
  const time = (key: 'offStart' | 'offEnd') => (
    <label className="flex items-center justify-between gap-3">
      <span className="min-w-0 text-sm font-medium">{t(key)}</span>
      <span className="w-28 shrink-0">
        <input
          key={control[key]}
          type="time"
          defaultValue={toTime(control[key])}
          className={`${inputClass} block h-10 min-w-0 appearance-none`}
          onBlur={(e) => {
            const minutes = toMinutes(e.currentTarget.value);
            if (minutes !== null && minutes !== control[key]) set({ [key]: minutes });
          }}
        />
      </span>
    </label>
  );

  const power = status
    ? [
        status.external ? (status.charging ? t('charging') : t('plugged')) : t('unplugged'),
        status.temperature === null ? null : t('temperature', { degrees: Math.round(status.temperature) }),
        status.chargeControl === 'ok' ? null : t(`chargeControl.${status.chargeControl}`),
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left outline-none transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{summary}</span>
        <span className="flex shrink-0 items-center gap-1 text-sm font-medium">
          {t('control')}
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </span>
      </button>

      {open && (
        <div className="divide-y divide-border pt-1 [&>*]:py-3">
          {error && (
            <div>
              <ErrorText code={error} />
            </div>
          )}

          <div>
            <Switch label={t('away')} hint={t('awayHint')} checked={control.away} disabled={pending} onChange={(away) => set({ away })} />
          </div>

          <div>
            {choices(
              t('screen'),
              control.screenOverride,
              ['auto', 'on', 'off'] as const,
              (value) => t(`override.${value}`),
              (screenOverride) => ({ screenOverride }),
              control.overrideUntil > 0
                ? t('overrideHint', { time: formatTime(locale, new Date(control.overrideUntil * 1000)) })
                : undefined,
            )}
          </div>

          <div className="space-y-2">
            {brightness('dayBrightness', 5)}
            {brightness('nightBrightness', 1)}
          </div>

          <div className="space-y-2">
            {time('offStart')}
            {time('offEnd')}
            <p className="text-xs text-muted-foreground">{t('scheduleHint')}</p>
            <Switch label={t('wakeOnTouch')} checked={control.wakeOnTouch} disabled={pending} onChange={(wakeOnTouch) => set({ wakeOnTouch })} />
          </div>

          <div className="space-y-1.5">
            {choices(
              t('batteryMode'),
              control.chargeMode,
              ['auto', 'full'] as const,
              (value) => t(`charge.${value}`),
              (chargeMode) => ({ chargeMode }),
              t(`batteryHint.${control.chargeMode}`),
            )}
            {power && <p className="text-xs text-muted-foreground first-letter:uppercase">{power}</p>}
          </div>

          <div>
            <button type="button" disabled={pending} onClick={() => set({ reload: true })} className={`${ghostButton} w-full border border-border`}>
              <RotateCw className="size-4" />
              {t('reload')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
