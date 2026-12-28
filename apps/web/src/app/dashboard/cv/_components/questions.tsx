'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, ChevronDown, Copy, Loader2, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ApiError, cardClass, ghostButton, inputClass, primaryButton, request, secondaryButton, sendJson, type Question } from './api';
import { FoldedText } from './folded-text';

const POLL_MS = 3000;
const MIN_CHARS = 3;
const MAX_CHARS = 2000;

const isPending = (q: Question) => q.status === 'queued' || q.status === 'answering';

/**
 * Preguntas del proceso de selección de una oferta. Consulta su propia ruta y
 * no el detalle: así no se pierden los retoques a medias de la selección o la carta.
 */
export function Questions({ postingId }: { postingId: string }) {
  const t = useTranslations('cv.detail.questions');
  const tErrors = useTranslations('cv.errors');
  const url = `/api/cv/postings/${postingId}/questions`;
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);

  const reload = useCallback(async () => {
    const data = await request<{ questions: Question[] }>(url);
    setQuestions(data.questions);
  }, [url]);

  const errorText = useCallback((code: string) => (tErrors.has(code) ? tErrors(code) : code), [tErrors]);

  useEffect(() => {
    reload().catch((err) => setError(errorText(err instanceof ApiError ? err.code : 'unreachable')));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sólo al abrir la oferta
  }, [reload]);

  const waiting = questions?.some(isPending) ?? false;
  // `polls` cuenta también las consultas fallidas: un corte de red no detiene la espera.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      reload()
        .catch(() => {})
        .finally(() => setPolls((n) => n + 1));
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, polls, reload]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'unreachable';
      setError(code === 'no_bank' ? t('noBank') : errorText(code));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const question = text.trim();
  const canSend = !busy && question.length >= MIN_CHARS;
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (canSend && (await act(() => sendJson(url, 'POST', { question })))) setText('');
  };

  return (
    <section className={`${cardClass} space-y-4`}>
      <h2 className="font-semibold">{t('title')}</h2>

      {questions && questions.length > 0 && (
        <ul className="space-y-3">
          {questions.map((q, i) => (
            <QuestionItem
              key={q.id}
              item={q}
              latest={i === questions.length - 1}
              disabled={busy}
              errorText={errorText}
              onRetry={() => act(() => request(`${url}/${q.id}/retry`, { method: 'POST' }))}
              onDelete={() => window.confirm(t('deleteConfirm')) && act(() => request(`${url}/${q.id}`, { method: 'DELETE' }))}
            />
          ))}
        </ul>
      )}

      <form onSubmit={submit} className="space-y-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(e);
          }}
          rows={3}
          maxLength={MAX_CHARS}
          aria-label={t('label')}
          placeholder={t('placeholder')}
          className={`${inputClass} resize-y leading-relaxed`}
        />
        {error && (
          <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
            {error}
          </p>
        )}
        <button type="submit" disabled={!canSend} className={primaryButton}>
          <Send className="size-4" />
          {t('ask')}
        </button>
      </form>
    </section>
  );
}

function QuestionItem({
  item,
  latest,
  disabled,
  errorText,
  onRetry,
  onDelete,
}: {
  item: Question;
  latest: boolean;
  disabled: boolean;
  errorText: (code: string) => string;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('cv.detail.questions');
  const [copied, setCopied] = useState(false);
  // Las ya contestadas se pliegan, menos la última; lo que elija el usuario manda.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const foldable = item.status === 'ready';
  const open = !foldable || (toggled ?? latest);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.answer ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Sin permiso de portapapeles el texto sigue ahí para seleccionarlo a mano.
    }
  };

  return (
    <li className="space-y-3 rounded-xl border border-border/60 p-3 text-base sm:p-4 sm:text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {open ? (
            <FoldedText text={item.question} lines={3} className="font-medium" />
          ) : (
            <p className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{item.question}</p>
          )}
        </div>
        {item.status !== 'answering' && (
          <button type="button" disabled={disabled} onClick={onDelete} aria-label={t('delete')} title={t('delete')} className={`${ghostButton} -mr-1 -mt-1.5 min-h-11 shrink-0 sm:min-h-9 text-muted-foreground`}>
            <Trash2 className="size-4" />
          </button>
        )}
      </div>

      {foldable && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setToggled(!open)}
          className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-medium text-primary sm:min-h-8"
        >
          {t(open ? 'hideAnswer' : 'showAnswer')}
          <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      )}

      {isPending(item) && (
        <p className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
          <Loader2 className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
          {t(item.status === 'queued' ? 'queued' : 'answering')}
        </p>
      )}

      {item.status === 'failed' && (
        <div className="space-y-2">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{errorText(item.errorCode ?? 'failed')}</span>
          </p>
          <button type="button" disabled={disabled} onClick={onRetry} className={secondaryButton}>
            <RefreshCw className="size-4" />
            {t('retry')}
          </button>
        </div>
      )}

      {open && item.status === 'ready' && item.answer && (
        <>
          <FoldedText text={item.answer} lines={10} />
          <button type="button" onClick={copy} className={secondaryButton}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {t(copied ? 'copied' : 'copy')}
          </button>
          {item.notes.length > 0 && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <p className="text-xs font-medium text-primary">{t('notes')}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {item.notes.map((n, i) => (
                  <li key={i} className="[overflow-wrap:anywhere]">{n}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </li>
  );
}
