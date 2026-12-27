'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Luggage, Settings2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { AwayView } from '@/lib/away-mode-logic';
import { endAwayMode } from '../../away-actions';
import { AwaySheet, clock } from './away-sheet';

/** Mientras algo está pendiente, el servidor reintenta cada minuto: la tarjeta lo sigue. */
const REFRESH_MS = 20_000;

/**
 * «Fuera de casa»: un botón que prepara la casa para una ausencia y otro que la
 * devuelve a como estaba. Un viewer ve el estado, sin botones ni detalles.
 */
export function AwayCard({ view, canManage }: { view: AwayView; canManage: boolean }) {
  const t = useTranslations('dashboard.away');
  const locale = useLocale();
  const router = useRouter();
  const [sheet, setSheet] = useState<'start' | 'settings' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ending, startEnding] = useTransition();

  const { status, settings } = view;
  const active = status === 'on';
  const problems = canManage && (view.pending.length > 0 || view.camerasOffline.length > 0);
  const follow = status === 'restoring' || (active && problems);

  useEffect(() => {
    if (!follow) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [follow, router]);

  const end = () => {
    setError(null);
    startEnding(async () => {
      const result = await endAwayMode();
      if (result.error) setError(result.error);
      router.refresh();
    });
  };

  const degrees = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(settings.heatingTemperature);
  const summary = [
    settings.heatingOff ? t('summaryHeatingOff') : t('summaryHeating', { degrees }),
    ...(settings.lightIds.length > 0
      ? [t('summaryLights', { start: clock(settings.lightStart), end: clock(settings.lightEnd) })]
      : []),
  ].join(' · ');

  return (
    <section
      aria-label={t('title')}
      className={`surface rounded-3xl px-5 py-4 ${active ? 'ring-2 ring-primary/60' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Luggage className={`size-5 shrink-0 ${active ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="font-medium leading-snug">{active ? t('titleOn') : t('title')}</h2>
          <p className="text-sm leading-snug text-muted-foreground" aria-live="polite">
            {status === 'restoring' ? t('restoring') : active ? (canManage ? summary : t('on')) : t('off')}
          </p>
        </div>
        {canManage && (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={active ? end : () => setSheet('start')}
              disabled={ending}
              className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition disabled:opacity-50 sm:flex-none ${
                active ? 'border border-border hover:bg-accent' : 'bg-primary text-primary-foreground hover:opacity-90'
              }`}
            >
              {ending && <Loader2 className="size-4 animate-spin" />}
              {active ? t('turnOff') : t('turnOn')}
            </button>
            <button
              type="button"
              onClick={() => setSheet('settings')}
              aria-label={t('settings')}
              title={t('settings')}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground transition hover:bg-accent hover:text-foreground"
            >
              <Settings2 className="size-4" />
            </button>
          </div>
        )}
      </div>

      {problems && (
        <ul className="mt-3 space-y-1.5 border-t border-border/70 pt-3 text-sm">
          {view.camerasOffline.map((name) => (
            <li key={name} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {t('cameraOffline', { name })}
            </li>
          ))}
          {view.pending.map(({ part, name }) => (
            <li key={`${part}:${name}`} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {t('pending', { what: name ? `${t(`part_${part}`)} (${name})` : t(`part_${part}`) })}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {sheet && <AwaySheet mode={sheet} view={view} onClose={() => setSheet(null)} />}
    </section>
  );
}
