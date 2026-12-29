'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2, Mail, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  APPLICATION_STATUSES,
  currentMark,
  MAX_APPLICATION_NOTE_CHARS,
  type ApplicationEntry,
  type ApplicationStatus,
} from '@/lib/cv/application';
import { ApiError, cardClass, ghostButton, inputClass, primaryButton, request, sendJson } from './api';
import { APPLICATION_ICONS, ApplicationBadge, FullTrack, useDayFormat } from './application-track';
import { FoldedText } from './folded-text';

/** Hoy en la zona horaria del aparato, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

/**
 * Seguimiento de la candidatura. Usa su propia ruta y no recarga el detalle:
 * así no se pierden los retoques a medias de la selección o la carta.
 */
export function Application({ postingId }: { postingId: string }) {
  const t = useTranslations('cv.application');
  const tErrors = useTranslations('cv.errors');
  const day = useDayFormat();
  const url = `/api/cv/postings/${postingId}/application`;
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [draft, setDraft] = useState<{ status: ApplicationStatus; happenedOn: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const reload = useCallback(async () => {
    setEntries((await request<{ entries: ApplicationEntry[] }>(url)).entries);
  }, [url]);

  const errorText = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : 'unreachable';
    return t.has(`problem.${code}`) ? t(`problem.${code}`) : tErrors.has(code) ? tErrors(code) : t('failed');
  };

  useEffect(() => {
    reload().catch((err) => setError(errorText(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sólo al abrir la oferta
  }, [reload]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const current = entries ? currentMark(entries) : null;

  const start = (status: ApplicationStatus) => {
    // Cambiar de paso con el formulario abierto conserva la nota ya escrita.
    setDraft((d) => ({ status, happenedOn: d?.happenedOn ?? today(), note: d?.note ?? '' }));
    requestAnimationFrame(() => form.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (draft && !busy && (await act(() => sendJson(url, 'POST', draft)))) setDraft(null);
  };

  if (!entries) {
    return (
      <section className={cardClass}>
        {error ? (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        ) : (
          <Loader2 className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label={t('loading')} />
        )}
      </section>
    );
  }

  return (
    <section className={`${cardClass} space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        <ApplicationBadge status={current?.status ?? null} date={current?.happenedOn} />
      </div>

      <FullTrack entries={entries} onPick={start} />

      {draft ? (
        <form ref={form} onSubmit={submit} className="space-y-4 rounded-xl border border-border/60 p-3 sm:p-4">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('what')}</legend>
            <div className="flex flex-wrap gap-2">
              {APPLICATION_STATUSES.map((status) => {
                const Icon = APPLICATION_ICONS[status];
                return (
                  <label
                    key={status}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border/60 px-3 text-sm transition hover:bg-accent/40 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring sm:min-h-9"
                  >
                    <input
                      type="radio"
                      name="application-status"
                      checked={draft.status === status}
                      onChange={() => setDraft({ ...draft, status })}
                      className="sr-only"
                    />
                    <Icon className="size-4" aria-hidden />
                    {t(`status.${status}`)}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t('date')}</span>
            <input
              type="date"
              required
              max={today()}
              value={draft.happenedOn}
              onChange={(e) => setDraft({ ...draft, happenedOn: e.target.value })}
              className={`${inputClass} block sm:w-48`}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t('note')}</span>
            <textarea
              rows={4}
              maxLength={MAX_APPLICATION_NOTE_CHARS}
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              placeholder={t('notePlaceholder')}
              className={`${inputClass} resize-y leading-relaxed`}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !draft.happenedOn} className={primaryButton}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('save')}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={ghostButton}>
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => start(current ? current.status : 'sent')} className={`${primaryButton} w-full sm:w-auto`}>
          <Plus className="size-4" />
          {t('add')}
        </button>
      )}

      {error && (
        <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {entries.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-medium text-muted-foreground">{t('history')}</h3>
          <ul className="divide-y divide-border/60">
            {entries.map((e) => {
              const Icon = APPLICATION_ICONS[e.status];
              return (
                <li key={e.id} className="py-3">
                  <div className="flex items-center gap-2.5">
                    <Icon className={`size-4 shrink-0 ${e.status === 'rejected' ? 'text-destructive' : 'text-primary'}`} aria-hidden />
                    <p className="min-w-0 flex-1 text-base sm:text-sm">
                      <span className="font-medium">{t(`status.${e.status}`)}</span>
                      <span className="ml-2 text-sm text-muted-foreground tnum">{day(e.happenedOn)}</span>
                      {e.source === 'mail' && (
                        <Mail role="img" aria-label={t('fromMail')} className="ml-2 inline size-3.5 text-muted-foreground" />
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => window.confirm(t('deleteConfirm')) && act(() => request(`${url}/${e.id}`, { method: 'DELETE' }))}
                      aria-label={t('delete', { status: t(`status.${e.status}`), date: day(e.happenedOn) })}
                      className={`${ghostButton} -my-1 min-h-11 text-muted-foreground sm:min-h-9`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  {e.note && (
                    <div className="mt-1 sm:pl-[1.625rem]">
                      <FoldedText text={e.note} lines={4} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
