'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Volume2, Waves, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import {
  MOTION_LEVELS,
  SOUND_THRESHOLDS,
  type DetectionPatch,
  type DetectionSettings,
} from '@/lib/camera-detection-levels';

const ERROR_KEYS = {
  unreachable: 'detectionUnreachable',
  unsupported: 'detectionUnsupported',
  rejected: 'detectionRejected',
} as const;
type ErrorKey = (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS] | 'detectionFailed';

type Answer = { settings: DetectionSettings } | { error: ErrorKey };

async function request(cameraId: string, patch?: DetectionPatch): Promise<Answer> {
  try {
    const res = await fetch(`/api/cameras/${cameraId}/detection`, {
      cache: 'no-store',
      ...(patch && {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }),
    });
    const data = await res.json();
    if (res.ok) return { settings: data as DetectionSettings };
    return { error: ERROR_KEYS[data.error as keyof typeof ERROR_KEYS] ?? 'detectionFailed' };
  } catch {
    return { error: 'detectionFailed' };
  }
}

/** Lo que el usuario ha tocado: a la cámara solo se le manda eso. */
function changes(current: DetectionSettings, draft: DetectionSettings): DetectionPatch {
  const patch: DetectionPatch = {};
  if (draft.soundEnabled !== current.soundEnabled) patch.soundEnabled = draft.soundEnabled;
  if (draft.soundThreshold !== null && draft.soundThreshold !== current.soundThreshold) {
    patch.soundThreshold = draft.soundThreshold;
  }
  if (draft.motionSensitivity !== null && draft.motionSensitivity !== current.motionSensitivity) {
    patch.motionSensitivity = draft.motionSensitivity;
  }
  return patch;
}

export function DetectionDialog({
  cameraId,
  cameraName,
  onClose,
}: {
  cameraId: string;
  cameraName: string;
  onClose: () => void;
}) {
  const t = useTranslations('cameras');
  const tc = useTranslations('common');
  const [current, setCurrent] = useState<DetectionSettings | null>(null);
  const [draft, setDraft] = useState<DetectionSettings | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const show = useCallback((answer: Answer) => {
    if ('error' in answer) {
      setError(answer.error);
    } else {
      setCurrent(answer.settings);
      setDraft(answer.settings);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void request(cameraId).then((answer) => {
      if (alive) show(answer);
    });
    return () => {
      alive = false;
    };
  }, [cameraId, show]);

  const retry = async () => {
    setError(null);
    show(await request(cameraId));
  };

  const edit = (next: Partial<DetectionSettings>) => {
    setSaved(false);
    setError(null);
    setDraft((d) => d && { ...d, ...next });
  };

  const patch = current && draft ? changes(current, draft) : {};
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    setSaving(true);
    setError(null);
    const answer = await request(cameraId, patch);
    show(answer);
    setSaved('settings' in answer);
    setSaving(false);
  };

  return (
    <BottomSheet onClose={onClose} className="max-w-lg">
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('detectionTitle')}</h2>
          <p className="truncate text-xs text-muted-foreground">{cameraName}</p>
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

      <div className="p-6">
        {!draft && !error && (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('detectionLoading')}
          </p>
        )}

        {!draft && error && (
          <div className="space-y-4 py-4 text-center">
            <p role="alert" className="text-sm text-muted-foreground">
              {t(error)}
            </p>
            {error !== 'detectionUnsupported' && (
              <button
                type="button"
                onClick={retry}
                className="rounded-md border border-border px-4 py-2 text-sm transition hover:bg-accent"
              >
                {tc('retry')}
              </button>
            )}
          </div>
        )}

        {draft && (
          <div className="space-y-6">
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  <Volume2 className="size-4 text-muted-foreground" />
                  {t('detectionSound')}
                </h3>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.soundEnabled}
                  aria-label={t('detectionSound')}
                  disabled={saving}
                  onClick={() => edit({ soundEnabled: !draft.soundEnabled })}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
                    draft.soundEnabled ? 'bg-primary' : 'bg-muted-foreground/30'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 size-5 rounded-full bg-background shadow transition-all ${
                      draft.soundEnabled ? 'left-[1.375rem]' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
              <Levels
                name="soundThreshold"
                label={t('detectionSoundThreshold')}
                className="grid-cols-3"
                disabled={saving || !draft.soundEnabled}
                options={SOUND_THRESHOLDS.map((value) => ({ value, label: `${value} dB` }))}
                value={draft.soundThreshold}
                onChange={(soundThreshold) => edit({ soundThreshold })}
              />
              <p className="text-xs text-muted-foreground">{t('detectionSoundHint')}</p>
            </section>

            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <Waves className="size-4 text-muted-foreground" />
                {t('detectionMotion')}
              </h3>
              <Levels
                name="motionSensitivity"
                label={t('detectionMotion')}
                className="grid-cols-3"
                disabled={saving}
                options={MOTION_LEVELS.map((value) => ({ value, label: t(`detectionLevel_${value}`) }))}
                value={draft.motionSensitivity}
                onChange={(motionSensitivity) => edit({ motionSensitivity })}
              />
              <p className="text-xs text-muted-foreground">
                {t('detectionMotionHint')}{' '}
                {draft.modes.length > 0
                  ? t('detectionReactsTo', {
                      modes: draft.modes.map((mode) => t(`detectionMode_${mode}`)).join(', '),
                    })
                  : t('detectionReactsToNothing')}
              </p>
            </section>

            {error && (
              <p
                role="alert"
                className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {t(error)}
              </p>
            )}
            {saved && !dirty && (
              <p role="status" className="text-center text-sm text-muted-foreground">
                {t('detectionSaved')}
              </p>
            )}

            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              {saving ? t('detectionSaving') : tc('saveChanges')}
            </button>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

function Levels<T extends string | number>({
  name,
  label,
  className,
  options,
  value,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  className: string;
  options: { value: T; label: string }[];
  value: T | null;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset disabled={disabled} className={`grid gap-2 disabled:opacity-50 ${className}`}>
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border text-sm tabular-nums transition has-[:checked]:border-primary has-[:checked]:bg-primary/15 has-[:checked]:font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-default"
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
