'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Lightbulb, Loader2, Minus, Plus, Thermometer, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import {
  AWAY_MAX_TEMPERATURE,
  AWAY_MIN_TEMPERATURE,
  LIGHT_JITTER_MINUTES,
  type AwaySettings,
  type AwayView,
} from '@/lib/away-mode-logic';
import { startAwayMode, updateAwaySettings } from '../../away-actions';

/** Minutos desde medianoche → 'HH:MM'. */
export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const toMinutes = (value: string): number | null => {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Los mismos ajustes para activarlo (con lo que va a pasar a la vista) y para cambiarlos. */
export function AwaySheet({
  mode,
  view,
  onClose,
}: {
  mode: 'start' | 'settings';
  view: AwayView;
  onClose: () => void;
}) {
  const t = useTranslations('dashboard.away');
  const tc = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const [draft, setDraft] = useState<AwaySettings>(view.settings);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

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

  const submit = () =>
    startSaving(async () => {
      setError(null);
      const result = await (mode === 'start' ? startAwayMode(draft) : updateAwaySettings(draft));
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
        <h2 className="text-lg font-semibold">{mode === 'start' ? t('title') : t('settingsTitle')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={tc('close')}
          className="rounded-md p-2 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <fieldset disabled={saving} className="space-y-6 p-6">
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

        {mode === 'start' && <p className="text-sm text-muted-foreground">{t('startAlso')}</p>}
        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={saving || sameTimes}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
        >
          {saving && <Loader2 className="size-4 animate-spin" />}
          {saving ? t('working') : mode === 'start' ? t('turnOn') : tc('saveChanges')}
        </button>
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
