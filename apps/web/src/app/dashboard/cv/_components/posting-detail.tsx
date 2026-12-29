'use client';

import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import {
  ApiError,
  cardClass,
  formatBytes,
  ghostButton,
  inputClass,
  isRunning,
  primaryButton,
  readingText,
  request,
  secondaryButton,
  sendJson,
  type BankShape,
  type PostingDetail as Detail,
  type PostingFile,
} from './api';
import { Application } from './application';
import { KeyFacts } from './key-facts';
import { Questions } from './questions';
import { SelectionEditor } from './selection-editor';
import { StatusBadge } from './status-badge';

const POLL_MS = 3000;

const TABS = ['tracking', 'questions', 'cv', 'posting'] as const;
type Tab = (typeof TABS)[number];

export function PostingDetail({ initial }: { initial: Detail }) {
  const t = useTranslations('cv.detail');
  const tErrors = useTranslations('cv.errors');
  const router = useRouter();
  const [detail, setDetail] = useState(initial);
  const [bank, setBank] = useState<BankShape | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Un CV general no es de ninguna oferta: no tiene candidatura que seguir.
  const tabs = TABS.filter((id) => id !== 'tracking' || initial.kind !== 'general');
  const asked = useSearchParams().get('tab');
  const [tab, setTab] = useState<Tab>(
    () => tabs.find((id) => id === asked) ?? (initial.kind === 'general' || initial.status !== 'ready' ? 'cv' : 'tracking'),
  );

  const selectTab = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    const next = tabs[(tabs.indexOf(tab) + delta + tabs.length) % tabs.length]!;
    selectTab(next);
    document.getElementById(`cv-detail-tab-${next}`)?.focus();
  };

  const reload = useCallback(async () => {
    setDetail(await request<Detail>(`/api/cv/postings/${initial.id}`));
  }, [initial.id]);

  // Mientras no acaba, se consulta el estado cada 3 s con peticiones cortas:
  // el modelo puede tardar minutos y el túnel corta las peticiones largas.
  useEffect(() => {
    const factsPending = detail.kind === 'posting' && Boolean(detail.postingText?.trim()) && !detail.facts && !detail.factsError;
    if (!isRunning(detail.status) && !factsPending) return;
    const timer = setTimeout(() => {
      reload().catch(() => {});
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [detail, reload]);

  // El editor de selección necesita el banco (nombres de proyectos y textos de bullets).
  useEffect(() => {
    if (!detail.selection || bank) return;
    request<{ raw: string | null }>('/api/cv/bank')
      .then((b) => b.raw && setBank(JSON.parse(b.raw) as BankShape))
      .catch(() => {});
  }, [detail.selection, bank]);

  const errorText = (code: string) => (tErrors.has(code) ? tErrors(code) : code);

  const act = async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      if (okText) setNotice({ kind: 'ok', text: okText });
      await reload();
      return true;
    } catch (err) {
      const code = err instanceof ApiError ? err.code : String(err);
      const details = err instanceof ApiError ? err.body.details : undefined;
      const extra = Array.isArray(details) ? `: ${details.join(' · ')}` : typeof details === 'string' ? `: ${details.slice(0, 300)}` : '';
      setNotice({ kind: 'error', text: `${errorText(code)}${extra}` });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const retry = (fresh: boolean) => act(() => sendJson(`/api/cv/postings/${detail.id}/retry`, 'POST', { fresh }));
  // Sin act(): después de borrar no hay detalle que recargar.
  const remove = async () => {
    if (!window.confirm(t('deleteConfirm'))) return;
    setBusy(true);
    setNotice(null);
    try {
      await request(`/api/cv/postings/${detail.id}`, { method: 'DELETE' });
      router.push('/dashboard/cv?tab=postings');
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err instanceof ApiError ? err.code : String(err)) });
      setBusy(false);
    }
  };

  const cvFiles = detail.files.filter((f) => f.kind === 'cv_pdf' || f.kind === 'cv_tex');
  const letterFiles = detail.files.filter((f) => f.kind === 'letter_pdf' || f.kind === 'letter_tex');
  const attachments = detail.files.filter((f) => f.kind === 'attachment');
  const running = isRunning(detail.status);

  return (
    <div className="space-y-4 sm:space-y-6">
      <Link href="/dashboard/cv?tab=postings" className={`${ghostButton} -ml-2.5 text-muted-foreground`}>
        <ArrowLeft className="size-4" />
        {t('back')}
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-display-sm">
            {detail.kind === 'general' ? t('general') : detail.title || t('untitled')}
          </h1>
          <p className="mt-1.5 text-base text-muted-foreground [overflow-wrap:anywhere] sm:text-sm">
            {[detail.company, detail.location, detail.lang?.toUpperCase()].filter(Boolean).join(' · ')}
          </p>
        </div>
        {detail.status !== 'ready' && <StatusBadge status={detail.status} />}
      </header>

      {notice && (
        <p
          role="status"
          className={`rounded-md border px-3 py-2 text-sm ${
            notice.kind === 'error' ? 'border-destructive/50 bg-destructive/10' : 'border-border/60 bg-accent/40'
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="max-w-full overflow-x-auto">
        <div role="tablist" aria-label={t('tabs.label')} onKeyDown={onTabKey} className="flex w-full min-w-max rounded-full border border-border/60 p-1 sm:inline-flex sm:w-auto">
          {tabs.map((id) => (
            <button
              key={id}
              id={`cv-detail-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={`cv-detail-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => selectTab(id)}
              className={`min-h-10 flex-1 whitespace-nowrap rounded-full px-2 text-sm transition sm:min-h-8 sm:px-4 ${
                tab === id ? 'bg-foreground text-background' : 'hover:bg-accent/40'
              }`}
            >
              {t(`tabs.${id}`)}
            </button>
          ))}
        </div>
      </div>

      {detail.kind !== 'general' && (
        <Panel id="tracking" tab={tab}>
          <Application postingId={detail.id} />
        </Panel>
      )}

      <Panel id="questions" tab={tab}>
        <Questions postingId={detail.id} />
      </Panel>

      <Panel id="cv" tab={tab}>
      {running && <Progress detail={detail} />}

      {detail.status === 'failed' && detail.errorCode && (
        <section className="space-y-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-5">
          <p className="flex items-start gap-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{errorText(detail.errorCode)}</span>
          </p>
          {detail.errorDetail && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">{t('errorDetail')}</summary>
              <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono">{detail.errorDetail}</pre>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            {(detail.postingText || detail.selection) && (
              <button type="button" disabled={busy} onClick={() => retry(false)} className={primaryButton}>
                <RefreshCw className="size-4" />
                {t('retry')}
              </button>
            )}
            {detail.selection && detail.postingText && (
              <button type="button" disabled={busy} onClick={() => retry(true)} className={secondaryButton}>
                {t('retryFresh')}
              </button>
            )}
          </div>
        </section>
      )}

      {(cvFiles.length > 0 || attachments.length > 0) && (
        <section className={`${cardClass} space-y-3`}>
          <h2 className="font-semibold">{t('files')}</h2>
          <FileList files={[...cvFiles, ...letterFiles, ...attachments]} />
        </section>
      )}

      {detail.selection && !running && (detail.postingText || detail.letterText || detail.kind !== 'general') && (
        <Letter
          key={detail.letterText ?? ''}
          detail={detail}
          disabled={busy}
          hasFiles={letterFiles.length > 0}
          startOpen={detail.letterText !== initial.letterText}
          onGenerate={() => act(() => request(`/api/cv/postings/${detail.id}/letter`, { method: 'POST' }))}
          onCompile={(text) => act(() => sendJson(`/api/cv/postings/${detail.id}/letter`, 'PUT', { text }), t('letterCompiled'))}
        />
      )}

      {detail.approach && <Report detail={detail} bank={bank} />}

      {detail.selection && !running && (
        <SelectionEditor
          key={detail.updatedAt}
          bank={bank}
          selection={detail.selection}
          disabled={busy}
          onRender={(selection) =>
            act(() => sendJson(`/api/cv/postings/${detail.id}/render`, 'POST', { selection }), t('rendered'))
          }
        />
      )}

      </Panel>

      <Panel id="posting" tab={tab}>
      {detail.kind === 'posting' && detail.postingText?.trim() && (
        <KeyFacts
          detail={detail}
          disabled={busy}
          onRetry={() => act(() => request(`/api/cv/postings/${detail.id}/facts`, { method: 'POST' }))}
        />
      )}
      {detail.postingText?.trim() && <FullPosting text={detail.postingText} />}
      <PostingFields detail={detail} disabled={busy} onSave={(fields) => act(() => sendJson(`/api/cv/postings/${detail.id}`, 'PATCH', fields), t('saved'))} />

      {!running && (
        <button type="button" disabled={busy} onClick={remove} className={`${ghostButton} text-destructive`}>
          <Trash2 className="size-4" />
          {t('delete')}
        </button>
      )}
      </Panel>
    </div>
  );
}

/** Todas las pestañas siguen montadas: desmontarlas perdería lo escrito a medias. */
function Panel({ id, tab, children }: { id: Tab; tab: Tab; children: ReactNode }) {
  return (
    <div id={`cv-detail-panel-${id}`} role="tabpanel" aria-labelledby={`cv-detail-tab-${id}`} hidden={tab !== id}>
      <div className="space-y-4 sm:space-y-6">{children}</div>
    </div>
  );
}

function Progress({ detail }: { detail: Detail }) {
  const t = useTranslations('cv.detail.progress');
  const step =
    detail.status === 'queued'
      ? t('queued', { position: detail.queuePosition ?? 1 })
      : detail.status === 'selecting'
        ? detail.selection
          ? t('writingLetter')
          : t('selecting')
        : t('rendering');
  return (
    <section className="glass flex items-center gap-3 rounded-2xl p-4 sm:p-5" aria-live="polite">
      <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
      <div>
        <p className="font-medium">{step}</p>
        <p className="text-sm text-muted-foreground">{t('hint')}</p>
      </div>
    </section>
  );
}

function FileList({ files }: { files: PostingFile[] }) {
  const t = useTranslations('cv.detail');
  return (
    <ul className="divide-y divide-border/60">
      {files.map((f) => {
        const pdf = f.mime === 'application/pdf';
        return (
          <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-base sm:text-sm">
            <FileText className={`size-4 shrink-0 ${pdf ? 'text-primary' : 'text-muted-foreground'}`} />
            <span className="min-w-0 flex-1 break-all">
              {f.fileName}
              <span className="ml-2 text-xs text-muted-foreground tnum">{formatBytes(f.size)}</span>
              {f.kind === 'attachment' && <span className="ml-2 text-xs text-muted-foreground">{t('imported')}</span>}
            </span>
            <span className="flex gap-1">
              {pdf && (
                <a href={`/api/cv/files/${f.id}?inline=1`} target="_blank" rel="noreferrer" className={ghostButton}>
                  <ExternalLink className="size-4" />
                  {t('open')}
                </a>
              )}
              <a href={`/api/cv/files/${f.id}`} className={ghostButton} aria-label={t('downloadFile', { name: f.fileName })}>
                <Download className="size-4" />
              </a>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Report({ detail, bank }: { detail: Detail; bank: BankShape | null }) {
  const t = useTranslations('cv.detail');
  const sel = detail.selection;
  const lang = sel?.lang ?? 'en';
  const variant = (key: 'headlineVariants' | 'summaryVariants', id: string | null) => {
    if (!bank || !id) return null;
    const localized = lang === 'es' ? bank[`${key}_es`] : bank[key];
    return localized?.[id] ?? bank[key][id] ?? null;
  };
  const adapted = (key: 'headlineVariants' | 'summaryVariants', value: string | undefined) =>
    bank !== null && value !== undefined && !(value in bank[key]);

  return (
    <section className={`${cardClass} space-y-4 [overflow-wrap:anywhere] ${readingText}`}>
      <h2 className="font-semibold">{t('report')}</h2>
      <div>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('approach')}</h3>
        <p className="leading-relaxed">{detail.approach}</p>
      </div>
      {detail.gaps.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('gaps')}</h3>
          <ul className="list-disc space-y-0.5 pl-5">
            {detail.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      {detail.editorialWarnings.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('warnings')}</h3>
          <ul className="list-disc space-y-0.5 pl-5">
            {detail.editorialWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {(['headline', 'summary'] as const).map((field) => {
        const key = field === 'headline' ? 'headlineVariants' : 'summaryVariants';
        const value = sel?.[field];
        if (!adapted(key, value)) return null;
        const base = variant(key, field === 'headline' ? detail.headlineBase : detail.summaryBase);
        return (
          <div key={field} className="rounded-xl border border-primary/30 bg-primary/5 p-3">
            <p className="text-xs font-medium text-primary">{t(`adapted.${field}`)}</p>
            <p className="mt-1">{value}</p>
            {base && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t('adapted.base')}: {base}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Letter({
  detail,
  disabled,
  hasFiles,
  startOpen,
  onGenerate,
  onCompile,
}: {
  detail: Detail;
  disabled: boolean;
  hasFiles: boolean;
  /** Recién escrita o recompilada en esta visita: se enseña abierta. */
  startOpen: boolean;
  onGenerate: () => void;
  onCompile: (text: string) => Promise<boolean>;
}) {
  const t = useTranslations('cv.detail.letter');
  const [text, setText] = useState(detail.letterText ?? '');
  const [open, setOpen] = useState(startOpen);

  if (!detail.letterText) {
    return (
      <section className={`${cardClass} flex flex-wrap items-center justify-between gap-3 text-base sm:text-sm`}>
        <p className="text-muted-foreground">{detail.postingText ? t('none') : t('noPostingText')}</p>
        {detail.postingText && (
          <button type="button" disabled={disabled} onClick={onGenerate} className={secondaryButton}>
            <Mail className="size-4" />
            {t('generate')}
          </button>
        )}
      </section>
    );
  }

  const dirty = text.trim() !== detail.letterText.trim();
  return (
    <section className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        <button type="button" aria-expanded={open} aria-controls="cv-letter-editor" onClick={() => setOpen(!open)} className={secondaryButton}>
          <Mail className="size-4" />
          {t(open ? 'close' : 'open')}
        </button>
      </div>
      <div id="cv-letter-editor" hidden={!open}>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('hint')}</p>
          <textarea aria-label={t('title')} value={text} onChange={(e) => setText(e.target.value)} rows={12} className={`${inputClass} resize-y leading-relaxed`} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={disabled || (!dirty && hasFiles) || text.trim().length < 20} onClick={() => onCompile(text)} className={primaryButton}>
              {t('compile')}
            </button>
            {detail.postingText && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => window.confirm(t('regenerateConfirm')) && onGenerate()}
                className={ghostButton}
              >
                <RefreshCw className="size-4" />
                {t('regenerate')}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** El texto original, cerrado hasta que se pide. */
function FullPosting({ text }: { text: string }) {
  const t = useTranslations('cv.detail');
  return (
    <details className={`${cardClass} group`}>
      <summary className="-my-2 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        {t('fullPosting')}
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <p className={`mt-4 max-w-[70ch] whitespace-pre-wrap [overflow-wrap:anywhere] ${readingText}`}>{text}</p>
    </details>
  );
}

function PostingFields({
  detail,
  disabled,
  onSave,
}: {
  detail: Detail;
  disabled: boolean;
  onSave: (fields: { title: string | null; company: string | null; location: string | null; url: string | null }) => Promise<boolean>;
}) {
  const t = useTranslations('cv.detail.fields');
  const format = useFormatter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: '', company: '', location: '', url: '' });

  const start = () => {
    setDraft({ title: detail.title ?? '', company: detail.company ?? '', location: detail.location ?? '', url: detail.url ?? '' });
    setEditing(true);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onSave({
      title: draft.title.trim() || null,
      company: draft.company.trim() || null,
      location: draft.location.trim() || null,
      url: draft.url.trim() || null,
    });
    if (ok) setEditing(false);
  };

  return (
    <section className={`${cardClass} space-y-3 text-base sm:text-sm`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        {!editing && (
          <button type="button" onClick={start} className={ghostButton}>
            <Pencil className="size-4" />
            {t('edit')}
          </button>
        )}
      </div>

      {editing ? (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          {(['title', 'company', 'location', 'url'] as const).map((k) => (
            <label key={k} className="space-y-1">
              <span className="text-xs text-muted-foreground">{t(k)}</span>
              <input
                type={k === 'url' ? 'url' : 'text'}
                maxLength={k === 'url' ? 2000 : 200}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                className={inputClass}
              />
            </label>
          ))}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={disabled} className={primaryButton}>
              {t('save')}
            </button>
            <button type="button" onClick={() => setEditing(false)} className={ghostButton}>
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr] [&_dd]:mb-2 sm:[&_dd]:mb-0 [&_dt]:text-sm">
          <dt className="text-muted-foreground">{t('created')}</dt>
          <dd>{format.dateTime(new Date(detail.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}</dd>
          {detail.url && (
            <>
              <dt className="text-muted-foreground">{t('url')}</dt>
              <dd className="break-all">
                <a href={detail.url} target="_blank" rel="noreferrer noopener" className="text-primary underline-offset-4 hover:underline">
                  <span className="line-clamp-2">{detail.url}</span>
                </a>
              </dd>
            </>
          )}
          {detail.bankVersion !== null && (
            <>
              <dt className="text-muted-foreground">{t('bankVersion')}</dt>
              <dd className="tnum">
                v{detail.bankLabel ?? detail.bankVersion}
                {detail.currentBankVersion !== null && detail.currentBankVersion !== detail.bankVersion && (
                  <span className="ml-2 text-muted-foreground">{t('bankNewer', { version: detail.currentBankLabel ?? detail.currentBankVersion })}</span>
                )}
              </dd>
            </>
          )}
        </dl>
      )}

    </section>
  );
}
