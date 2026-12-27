'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Lightbulb, Loader2, Minus, Plus, Thermometer, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import {
  AWAY_MAX_TEMPERATURE,
  AWAY_MIN_TEMPERATURE,
  LIGHT_JITTER_MINUTES,
  type AwaySettings,
  type AwayView,
} from '@/lib/away-mode-logic';
import { endAwayMode, startAwayMode, updateAwaySettings, type AwayActionResult } from '../away-actions';

/** Minutos desde medianoche → 'HH:MM'. */
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const toMinutes = (value: string): number | null => {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** «Calefacción a 20 °C · Luces sobre las 20:00–23:30». */
export function useAwaySummary(settings: AwaySettings): string {
  const t = useTranslations('dashboard.away');
  const locale = useLocale();
  const degrees = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(settings.heatingTemperature);
  const parts = [settings.heatingOff ? t('summaryHeatingOff') : t('summaryHeating', { degrees })];
  if (settings.lightIds.length > 0) {
    parts.push(t('summaryLights', { start: clock(settings.lightStart), end: clock(settings.lightEnd) }));
  }
  return parts.join(' · ');
}

/** Lo que todavía no está como debería. */
export function AwayProblems({ view }: { view: AwayView }) {
  const t = useTranslations('dashboard.away');
  const lines = [
    ...view.camerasOffline.map((name) => t('cameraOffline', { name })),
    ...view.pending.map(({ part, name }) =>
      t('pending', { what: name ? `${t(`part_${part}`)} (${name})` : t(`part_${part}`) }),
    ),
  ];
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-1.5 text-sm">
      {lines.map((line) => (
        <li key={line} className="flex gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {line}
        </li>
      ))}
    </ul>
  );
}

/** Todo «Fuera de casa» en una hoja: activarlo, terminarlo y sus ajustes. */
export function AwaySheet({ view, onClose }: { view: AwayView; onClose: () => void }) {
  const t = useTranslations('dashboard.away');
  const tc = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  // Lo que había al abrir: la página puede refrescarse con la hoja abierta.
  const [initial] = useState<AwaySettings>(view.settings);
  const [draft, setDraft] = useState<AwaySettings>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const active = view.status === 'on';
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  const edit = (next: Partial<AwaySettings>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...next }));
  };
  const step = (delta: number) =>
    edit({
      heatingTemperature: Math.min(
        AWAY_MAX_TEMPERATURE,
        Math.max(AWAY_MIN_TEMPERATURE, draft.heatingTemperature + delta),
      ),
    });
  const sameTimes = draft.lightStart === draft.lightEnd;

  const run = (action: () => Promise<AwayActionResult>) =>
    startSaving(async () => {
      setError(null);
      const result = await action();
      if (result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
      onClose();
    });

  return (
    <BottomSheet onClose={onClose} className="max-w-lg">
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('title')}</h2>
          <p className="text-xs text-muted-foreground">
            {view.status === 'restoring' ? t('restoring') : active ? t('on') : t('off')}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={tc('close')}
          className="rounded-md p-2 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <fieldset disabled={saving} className="min-w-0 space-y-6 p-6">
        <AwayProblems view={view} />
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Thermometer className="size-4 text-muted-foreground" />
            {t('heating')}
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <Choice name="away-heating" checked={!draft.heatingOff} onChange={() => edit({ heatingOff: false })}>
              {t('heatingHold')}
            </Choice>
            <Choice name="away-heating" checked={draft.heatingOff} onChange={() => edit({ heatingOff: true })}>
              {t('heatingOff')}
            </Choice>
          </div>
          {!draft.heatingOff && (
            <div className="flex items-center justify-center gap-5">
              <StepButton
                label={t('colder')}
                disabled={draft.heatingTemperature <= AWAY_MIN_TEMPERATURE}
                onClick={() => step(-0.5)}
              >
                <Minus className="size-4" />
              </StepButton>
              <output className="tnum w-28 text-center text-2xl font-semibold">
                {new Intl.NumberFormat(locale, { minimumFractionDigits: 1 }).format(draft.heatingTemperature)} °C
              </output>
              <StepButton
                label={t('warmer')}
                disabled={draft.heatingTemperature >= AWAY_MAX_TEMPERATURE}
                onClick={() => step(0.5)}
              >
                <Plus className="size-4" />
              </StepButton>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('heatingHint')}</p>
        </section>

        {view.lights.length > 0 && (
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Lightbulb className="size-4 text-muted-foreground" />
              {t('lights')}
            </h3>
            <div className="space-y-2">
              {view.lights.map((light) => (
                <label key={light.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={draft.lightIds.includes(light.id)}
                    onChange={(e) =>
                      edit({
                        lightIds: e.target.checked
                          ? [...draft.lightIds, light.id]
                          : draft.lightIds.filter((id) => id !== light.id),
                      })
                    }
                  />
                  {light.name}
                </label>
              ))}
            </div>
            {draft.lightIds.length > 0 && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <TimeField label={t('lightsOn')} value={draft.lightStart} onChange={(lightStart) => edit({ lightStart })} />
                  <TimeField label={t('lightsOff')} value={draft.lightEnd} onChange={(lightEnd) => edit({ lightEnd })} />
                </div>
                <p className="text-xs text-muted-foreground">{t('lightsHint', { minutes: LIGHT_JITTER_MINUTES })}</p>
              </>
            )}
            {sameTimes && (
              <p role="alert" className="text-sm text-destructive">
                {t('sameTimes')}
              </p>
            )}
          </section>
        )}

        {!active && <p className="text-sm text-muted-foreground">{t('startAlso')}</p>}
        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <div className="space-y-2">
          {/* Lo principal: activarlo si está apagado, darlo por terminado si está puesto. */}
          <button
            type="button"
            onClick={() => run(active ? endAwayMode : () => startAwayMode(draft))}
            disabled={saving || (!active && sameTimes)}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            {saving ? t('working') : active ? t('turnOff') : t('turnOn')}
          </button>
          {dirty && (
            <button
              type="button"
              onClick={() => run(() => updateAwaySettings(draft))}
              disabled={saving || sameTimes}
              className="min-h-11 w-full rounded-md border border-border px-4 text-sm font-medium transition hover:bg-accent disabled:opacity-40"
            >
              {active ? tc('saveChanges') : t('saveOnly')}
            </button>
          )}
        </div>
      </fieldset>
    </BottomSheet>
  );
}

function Choice({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border px-2 text-center text-sm transition has-[:checked]:border-primary has-[:checked]:bg-primary/15 has-[:checked]:font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-11 items-center justify-center rounded-full border border-border transition hover:bg-accent disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="block min-w-0 space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="time"
        required
        value={clock(value)}
        onChange={(e) => {
          const minutes = toMinutes(e.target.value);
          if (minutes !== null) onChange(minutes);
        }}
        className="tnum min-h-11 w-full rounded-md border border-border bg-background px-3"
      />
    </label>
  );
}
