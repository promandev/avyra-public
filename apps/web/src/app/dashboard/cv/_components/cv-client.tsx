'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, ChevronRight, Copy, FileText, Loader2, Send, Sparkles } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { currentMark, groupOf, type ApplicationGroup } from '@/lib/cv/application';
import { buildBookmarklet, decodeBookmarkletPayload } from '@/lib/cv/bookmarklet';
import {
  ApiError,
  ghostButton,
  inputClass,
  isRunning,
  primaryButton,
  request,
  sendJson,
  type PostingSummary,
} from './api';
import { ApplicationBadge, CompactTrack } from './application-track';
import { BankTab } from './bank-tab';
import { GenericCvs, type GenericCv } from './generic-cvs';
import { MailCheck } from './mail-check';
import { StatusBadge } from './status-badge';

const TABS = ['new', 'postings', 'bank'] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: string | null): value is Tab => value !== null && (TABS as readonly string[]).includes(value);

export type WorkerProblem = 'not_configured' | 'unreachable' | 'no_token' | null;

const MIN_CHARS = 200;
const MAX_CHARS = 30_000;

interface Props {
  workerProblem: WorkerProblem;
  hasBank: boolean;
  genericCvs: GenericCv[];
}

export function CvClient({ workerProblem, hasBank, genericCvs }: Props) {
  const t = useTranslations('cv');
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => (isTab(params.get('tab')) ? (params.get('tab') as Tab) : 'new'));

  const select = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'new') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.indexOf(tab);
    if (e.key === 'ArrowRight') select(TABS[(index + 1) % TABS.length]!);
    else if (e.key === 'ArrowLeft') select(TABS[(index - 1 + TABS.length) % TABS.length]!);
  };

  return (
    <div>
      {workerProblem && (
        <p role="status" className="mb-6 flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{t(`worker.${workerProblem}`)}</span>
        </p>
      )}

      {genericCvs.length > 0 && <GenericCvs items={genericCvs} />}

      <div className="mb-6 max-w-full overflow-x-auto">
        <div role="tablist" aria-label={t('title')} onKeyDown={onTabKey} className="inline-flex rounded-full border border-border/60 p-1">
          {TABS.map((id) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                id={`cv-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="cv-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => select(id)}
                className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm transition ${
                  selected ? 'bg-foreground text-background' : 'hover:bg-accent/40'
                }`}
              >
                {t(`tabs.${id}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div id="cv-panel" role="tabpanel" aria-labelledby={`cv-tab-${tab}`}>
        {tab === 'new' && <GenerateTab hasBank={hasBank} onGoBank={() => select('bank')} />}
        {tab === 'postings' && <PostingsTab />}
        {tab === 'bank' && <BankTab />}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------- //
// Generar
// --------------------------------------------------------------------------- //

function GenerateTab({ hasBank, onGoBank }: { hasBank: boolean; onGoBank: () => void }) {
  const t = useTranslations('cv.generate');
  const tErrors = useTranslations('cv.errors');
  const router = useRouter();
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [lang, setLang] = useState<'auto' | 'en' | 'es'>('auto');
  const [letter, setLetter] = useState(false);
  const [source, setSource] = useState<'app' | 'bookmarklet'>('app');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lo que manda el bookmarklet llega en el fragmento: se lee y se borra de la barra.
  useEffect(() => {
    const payload = decodeBookmarkletPayload(window.location.hash);
    if (!payload) return;
    setText(payload.description);
    setUrl(payload.url);
    setTitle(payload.title);
    setCompany(payload.company);
    setLocation(payload.location);
    setSource('bookmarklet');
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);

  const length = text.trim().length;
  const tooShort = length < MIN_CHARS;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (tooShort || sending) return;
    setSending(true);
    setError(null);
    try {
      const created = await sendJson<{ id: string }>('/api/cv/postings', 'POST', {
        postingText: text,
        url: url || null,
        title: title || null,
        company: company || null,
        location: location || null,
        langChoice: lang,
        letter,
        source,
      });
      router.push(`/dashboard/cv/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? tErrors.has(err.code) ? tErrors(err.code) : err.code : String(err));
      setSending(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="glass space-y-4 rounded-2xl p-5">
        {!hasBank && (
          <p className="flex flex-wrap items-center gap-2 rounded-xl bg-accent/50 px-3 py-2 text-sm">
            {t('noBank')}
            <button type="button" onClick={onGoBank} className="font-medium text-primary underline-offset-4 hover:underline">
              {t('goBank')}
            </button>
          </p>
        )}

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t('text')}</span>
          <textarea
            required
            rows={12}
            maxLength={MAX_CHARS}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('textPlaceholder')}
            className={`${inputClass} min-h-56 resize-y leading-relaxed`}
          />
          <span className={`block text-xs tnum ${tooShort && length > 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
            {tooShort ? t('minChars', { count: MIN_CHARS - length }) : t('chars', { count: length })}
          </span>
        </label>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t('url')}</span>
          <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={inputClass} />
        </label>

        <details className="group rounded-xl border border-border/50 px-3 py-2" open={Boolean(title || company || location)}>
          <summary className="cursor-pointer text-sm text-muted-foreground">{t('details')}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('jobTitle')}</span>
              <input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('company')}</span>
              <input maxLength={200} value={company} onChange={(e) => setCompany(e.target.value)} className={inputClass} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('location')}</span>
              <input maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} className={inputClass} />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t('detailsHint')}</p>
        </details>

        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{t('language')}</legend>
          <div className="inline-flex rounded-full border border-border/60 p-1">
            {(['auto', 'es', 'en'] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={lang === id}
                onClick={() => setLang(id)}
                className={`rounded-full px-3.5 py-1 text-sm transition ${lang === id ? 'bg-primary/15 font-medium' : 'hover:bg-accent/40'}`}
              >
                {t(`lang.${id}`)}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" checked={letter} onChange={(e) => setLetter(e.target.checked)} className="size-4 accent-primary" />
          {t('letter')}
        </label>

        {error && (
          <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
            {error}
          </p>
        )}

        <button type="submit" disabled={tooShort || sending || !hasBank} className={`${primaryButton} w-full py-2.5 sm:w-auto`}>
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {t('submit')}
        </button>
      </form>

      <BookmarkletCard />
    </div>
  );
}

function BookmarkletCard() {
  const t = useTranslations('cv.bookmarklet');
  const tTokens = useTranslations('cv.tokens');
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  const code = () => buildBookmarklet(window.location.origin, t('notFound'));

  // React 19 bloquea los href "javascript:", así que el enlace se pone en el DOM a mano.
  useEffect(() => {
    link.current?.setAttribute('href', code());
  });

  const copy = async () => {
    await navigator.clipboard.writeText(code());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <aside className="glass h-fit space-y-3 rounded-2xl p-5 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Send className="size-4 text-primary" />
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('body')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <a
          ref={link}
          onClick={(e) => e.preventDefault()}
          draggable
          className="inline-flex cursor-grab items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 font-medium active:cursor-grabbing"
        >
          <FileText className="size-4" />
          {t('linkLabel')}
        </a>
        <button type="button" onClick={copy} className={ghostButton}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? tTokens('copied') : tTokens('copy')}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{t('howTo')}</p>
    </aside>
  );
}

// --------------------------------------------------------------------------- //
// Ofertas
// --------------------------------------------------------------------------- //

const FILTERS = ['all', 'not_sent', 'active', 'closed', 'archived'] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_KEY = 'cv-postings-filter';

/** El filtro se recuerda en la pestaña del navegador, para no perderlo al volver de una oferta. */
function savedFilter(): Filter {
  try {
    return FILTERS.find((f) => f === window.sessionStorage.getItem(FILTER_KEY)) ?? 'all';
  } catch {
    return 'all';
  }
}

/** Hoy en la zona horaria del dispositivo, `YYYY-MM-DD`. */
function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** «Todas» deja fuera las archivadas: tienen su propio filtro. */
const matches = (filter: Filter, group: ApplicationGroup) => (filter === 'all' ? group !== 'archived' : group === filter);

function PostingsTab() {
  const t = useTranslations('cv.postings');
  const format = useFormatter();
  const [postings, setPostings] = useState<PostingSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = await request<{ postings: PostingSummary[] }>('/api/cv/postings');
        if (cancelled) return;
        setPostings(data.postings);
        setError(null);
        // Mientras algo se genera, la lista se refresca sola.
        if (data.postings.some((p) => isRunning(p.status))) timer = setTimeout(load, 5000);
      } catch (err) {
        if (!cancelled) setError(String(err instanceof Error ? err.message : err));
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [version]);

  const [filter, setFilter] = useState<Filter>(savedFilter);
  const grouped = useMemo(() => {
    const today = localToday();
    return (postings ?? []).map((p) => ({ posting: p, group: groupOf(currentMark(p.application), today) }));
  }, [postings]);
  const count = (id: Filter) => grouped.filter((g) => matches(id, g.group)).length;
  const rows = grouped.filter((g) => matches(filter, g.group)).map((g) => g.posting);

  const pick = (next: Filter) => {
    setFilter(next);
    try {
      window.sessionStorage.setItem(FILTER_KEY, next);
    } catch {
      // Sin almacenamiento el filtro funciona igual, sólo que no se recuerda.
    }
  };

  if (!postings) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        {error ? <AlertTriangle className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
        {error ? t('loadError') : t('loading')}
      </p>
    );
  }
  if (postings.length === 0) return <p className="glass rounded-2xl p-5 text-sm text-muted-foreground">{t('empty')}</p>;

  return (
    <div className="space-y-4">
      <MailCheck onChecked={refresh} />
      <div role="group" aria-label={t('filter.label')} className="flex flex-wrap gap-2">
        {FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => pick(id)}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm transition sm:min-h-8 ${
              filter === id ? 'border-primary bg-primary/10 font-medium' : 'border-border/60 hover:bg-accent/40'
            }`}
          >
            {t(`filter.${id}`)}
            <span className="text-muted-foreground tnum">{count(id)}</span>
          </button>
        ))}
      </div>
      {rows.length === 0 && <p className="glass rounded-2xl p-5 text-sm text-muted-foreground">{t('filter.empty')}</p>}
    <ul className={`glass divide-y divide-border/60 overflow-hidden rounded-2xl ${rows.length === 0 ? 'hidden' : ''}`}>
      {rows.map((p) => {
        const current = currentMark(p.application);
        return (
        <li key={p.id}>
          <Link href={`/dashboard/cv/${p.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-accent/40">
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-medium leading-snug [overflow-wrap:anywhere]">
                {p.title || t('untitled')}
              </p>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                {[p.company, format.dateTime(new Date(p.createdAt), { dateStyle: 'medium' }), p.lang?.toUpperCase()]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
                <CompactTrack entries={p.application} />
                <ApplicationBadge status={current?.status ?? null} date={current?.happenedOn} />
                {p.status !== 'ready' && <StatusBadge status={p.status} />}
              </div>
            </div>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
        );
      })}
    </ul>
    </div>
  );
}
