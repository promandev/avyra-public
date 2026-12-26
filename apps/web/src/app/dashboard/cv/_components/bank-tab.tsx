'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Check, Copy, Download, Eye, KeyRound, Loader2, RotateCcw, Save, Upload } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import {
  ApiError,
  formatBytes,
  ghostButton,
  inputClass,
  primaryButton,
  request,
  secondaryButton,
  sendJson,
  type BankState,
} from './api';

interface BankVersion {
  version: number;
  label: string;
  hash: string;
  source: 'app' | 'pc' | 'import';
  createdAt: string;
  size: number;
}

interface CvToken {
  id: string;
  name: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** La versión que ha llegado mientras se editaba, según el 409 de la API. */
function conflictOf(err: ApiError) {
  const version = Number(err.body.version);
  return { version, label: typeof err.body.label === 'string' ? err.body.label : String(version) };
}

type Notice = { kind: 'ok' | 'error'; text: string } | null;

export function BankTab() {
  const t = useTranslations('cv.bank');
  const [bank, setBank] = useState<BankState | null>(null);
  const [versions, setVersions] = useState<BankVersion[]>([]);
  const [draft, setDraft] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [conflict, setConflict] = useState<{ version: number; label: string } | null>(null);
  const [major, setMajor] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async (resetDraft: boolean) => {
    try {
      const [current, list] = await Promise.all([
        request<BankState>('/api/cv/bank'),
        request<{ versions: BankVersion[] }>('/api/cv/bank/versions'),
      ]);
      setBank(current);
      setVersions(list.versions);
      if (resetDraft) setDraft(current.raw ?? '');
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const dirty = bank !== null && draft !== (bank.raw ?? '');

  const save = async (baseVersion: number) => {
    if (!bank) return;
    setSaving(true);
    setErrors([]);
    setNotice(null);
    try {
      const result = await sendJson<{ status: 'saved' | 'unchanged'; label: string }>('/api/cv/bank', 'PUT', {
        baseVersion,
        raw: draft,
        major,
      });
      setConflict(null);
      setMajor(false);
      setNotice({ kind: 'ok', text: result.status === 'saved' ? t('saved', { version: result.label }) : t('unchanged') });
      await load(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_bank') setErrors((err.body.errors as string[]) ?? []);
      else if (err instanceof ApiError && err.code === 'conflict') setConflict(conflictOf(err));
      else setNotice({ kind: 'error', text: t('saveError') });
    } finally {
      setSaving(false);
    }
  };

  const restore = async ({ version, label }: BankVersion) => {
    if (!bank || !window.confirm(t('restoreConfirm', { version: label }))) return;
    try {
      const result = await sendJson<{ status: string; label: string }>(`/api/cv/bank/versions/${version}`, 'POST', {
        baseVersion: bank.version,
      });
      setNotice({ kind: 'ok', text: result.status === 'saved' ? t('restored', { version: label, newVersion: result.label }) : t('unchanged') });
      await load(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict') setConflict(conflictOf(err));
      else setNotice({ kind: 'error', text: t('saveError') });
    }
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDraft(await file.text());
    setNotice({ kind: 'ok', text: t('fileLoaded', { name: file.name }) });
  };

  if (!bank) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        {loadError ? <AlertTriangle className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
        {loadError ? t('loadError') : t('loading')}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <section className="glass space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{t('editorTitle')}</h2>
          <p className="text-sm text-muted-foreground">
            {bank.version ? t('currentVersion', { version: bank.label ?? bank.version, source: t(`source.${bank.source ?? 'app'}`) }) : t('none')}
          </p>
        </div>

        {bank.warnings.length > 0 && (
          <details className="rounded-xl bg-accent/50 px-3 py-2 text-sm">
            <summary className="cursor-pointer">{t('missingEs', { count: bank.warnings.length })}</summary>
            <p className="mt-2 break-words font-mono text-xs text-muted-foreground">{bank.warnings.map((w) => w.id).join(', ')}</p>
          </details>
        )}

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          rows={18}
          aria-label={t('editorTitle')}
          placeholder={t('placeholder')}
          className={`${inputClass} min-h-72 resize-y font-mono text-xs leading-relaxed`}
        />

        {errors.length > 0 && (
          <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
            <p className="font-medium">{t('invalid')}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 font-mono text-xs">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}

        {conflict !== null && (
          <div role="alert" className="space-y-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
            <p>{t('conflict', { version: conflict.label })}</p>
            <div className="flex flex-wrap gap-2">
              <a href={`/api/cv/bank/versions/${conflict.version}?view=1`} target="_blank" rel="noreferrer" className={secondaryButton}>
                <Eye className="size-4" />
                {t('viewLatest')}
              </a>
              <button type="button" onClick={() => save(conflict.version)} className={secondaryButton}>
                <Save className="size-4" />
                {t('overwrite', { version: conflict.label })}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConflict(null);
                  void load(true);
                }}
                className={ghostButton}
              >
                {t('discard')}
              </button>
            </div>
          </div>
        )}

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

        {bank.version > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={major}
              disabled={!dirty || saving}
              onChange={(e) => setMajor(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              {t('major')}
              <span className="block text-muted-foreground">{t('majorHint')}</span>
            </span>
          </label>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!dirty || saving || !draft.trim()} onClick={() => save(bank.version)} className={primaryButton}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {t('save')}
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className={secondaryButton}>
            <Upload className="size-4" />
            {t('upload')}
          </button>
          <input ref={fileInput} type="file" accept="application/json,.json" onChange={onFile} className="hidden" />
          {bank.version > 0 && (
            <a href={`/api/cv/bank/versions/${bank.version}`} className={secondaryButton}>
              <Download className="size-4" />
              {t('download')}
            </a>
          )}
          {dirty && (
            <button type="button" onClick={() => setDraft(bank.raw ?? '')} className={ghostButton}>
              <RotateCcw className="size-4" />
              {t('revert')}
            </button>
          )}
        </div>
      </section>

      {versions.length > 0 && <Versions versions={versions} current={bank.version} onRestore={restore} />}

      <Tokens />
    </div>
  );
}

function Versions({ versions, current, onRestore }: { versions: BankVersion[]; current: number; onRestore: (v: BankVersion) => void }) {
  const t = useTranslations('cv.bank');
  const format = useFormatter();
  return (
    <section className="glass rounded-2xl p-5">
      <h2 className="mb-3 font-semibold">{t('versions')}</h2>
      <ul className="divide-y divide-border/60">
        {versions.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
            <span className="min-w-14 font-medium tnum">v{v.label}</span>
            <span className="min-w-44 flex-1 text-muted-foreground">
              {format.dateTime(new Date(v.createdAt), { dateStyle: 'medium', timeStyle: 'short' })} · {t(`source.${v.source}`)} ·{' '}
              <span className="tnum">{formatBytes(v.size)}</span>
            </span>
            <span className="flex gap-1">
              <a href={`/api/cv/bank/versions/${v.version}?view=1`} target="_blank" rel="noreferrer" className={ghostButton} aria-label={t('view', { version: v.label })}>
                <Eye className="size-4" />
              </a>
              <a href={`/api/cv/bank/versions/${v.version}`} className={ghostButton} aria-label={t('downloadVersion', { version: v.label })}>
                <Download className="size-4" />
              </a>
              {v.version !== current && (
                <button type="button" onClick={() => onRestore(v)} className={ghostButton}>
                  <RotateCcw className="size-4" />
                  {t('restore')}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tokens() {
  const t = useTranslations('cv.tokens');
  const format = useFormatter();
  const [tokens, setTokens] = useState<CvToken[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await request<{ tokens: CvToken[] }>('/api/cv/tokens').catch(() => ({ tokens: [] }));
    setTokens(data.tokens);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await sendJson<{ id: string; token: string }>('/api/cv/tokens', 'POST', { name: name.trim() });
      setCreated(res.token);
      setCopied(false);
      setName('');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (token: CvToken) => {
    if (!window.confirm(t('revokeConfirm', { name: token.name }))) return;
    await request(`/api/cv/tokens/${token.id}`, { method: 'DELETE' }).catch(() => {});
    await load();
  };

  const envSnippet = created ? `AVYRA_URL=${typeof window === 'undefined' ? '' : window.location.origin}\nAVYRA_CV_TOKEN=${created}` : '';

  return (
    <section className="glass space-y-4 rounded-2xl p-5">
      <div>
        <h2 className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-4 text-primary" />
          {t('title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('body')}</p>
      </div>

      {created && (
        <div className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm">
          <p className="font-medium">{t('createdOnce')}</p>
          <pre className="overflow-x-auto whitespace-pre rounded-md bg-background/70 p-2 font-mono text-xs">{envSnippet}</pre>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(envSnippet);
              setCopied(true);
            }}
            className={secondaryButton}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? t('copied') : t('copy')}
          </button>
        </div>
      )}

      <form onSubmit={create} className="flex flex-wrap gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          placeholder={t('namePlaceholder')}
          aria-label={t('name')}
          className={`${inputClass} max-w-xs flex-1`}
        />
        <button type="submit" disabled={busy || !name.trim()} className={primaryButton}>
          {t('create')}
        </button>
      </form>

      {tokens && tokens.length > 0 && (
        <ul className="divide-y divide-border/60 text-sm">
          {tokens.map((tk) => (
            <li key={tk.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <span className={`font-medium ${tk.revokedAt ? 'text-muted-foreground line-through' : ''}`}>{tk.name}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {tk.revokedAt
                  ? t('revokedOn', { date: format.dateTime(new Date(tk.revokedAt), { dateStyle: 'medium' }) })
                  : tk.lastUsedAt
                    ? t('lastUsed', { date: format.dateTime(new Date(tk.lastUsedAt), { dateStyle: 'medium', timeStyle: 'short' }) })
                    : t('neverUsed')}
              </span>
              {!tk.revokedAt && (
                <button type="button" onClick={() => revoke(tk)} className={ghostButton}>
                  {t('revoke')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
