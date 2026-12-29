'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ExternalLink, Loader2, Mail, RefreshCw, Unplug } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { ApiError, ghostButton, inputClass, primaryButton, request, sendJson } from './api';

interface MailState {
  account: { address: string; lastCheckedAt: string | null; lastError: string | null } | null;
  running: boolean;
}

const URL = '/api/cv/mail';
const POLL_MS = 4000;
const APP_PASSWORDS_URL = 'https://myaccount.google.com/apppasswords';

/** Buzón del que salen las respuestas: conectarlo, revisarlo ahora y desconectarlo. */
export function MailCheck({ onChecked }: { onChecked: () => void }) {
  const t = useTranslations('cv.mail');
  const tErrors = useTranslations('cv.errors');
  const format = useFormatter();
  const [state, setState] = useState<MailState | null>(null);
  const [form, setForm] = useState<{ address: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasRunning = useRef(false);

  const reload = useCallback(async () => setState(await request<MailState>(URL)), []);

  useEffect(() => {
    // Sin poder leerlo, el control no se enseña: el resto de la página sigue igual.
    reload().catch(() => undefined);
  }, [reload]);

  const running = state?.running ?? false;
  useEffect(() => {
    if (wasRunning.current && !running) onChecked();
    wasRunning.current = running;
    if (!running) return;
    const timer = setInterval(() => void reload().catch(() => undefined), POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload, onChecked]);

  if (!state) return null;
  const { account } = state;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      const code = err instanceof ApiError && tErrors.has(err.code) ? err.code : 'failed';
      setError(code === 'failed' ? t('failed') : code === 'busy' ? t('busy') : tErrors(code));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    if (form && !busy && (await act(() => sendJson(URL, 'PUT', form)))) setForm(null);
  };

  const status = running
    ? t('checking')
    : account?.lastError
      ? account.lastError === 'mail_auth'
        ? t('rejected')
        : t('lastFailed')
      : account?.lastCheckedAt
        ? t('checked', { date: format.dateTime(new Date(account.lastCheckedAt), { dateStyle: 'medium', timeStyle: 'short' }) })
        : t('pending');

  return (
    <section aria-label={t('title')}>
      {form ? (
        <form onSubmit={connect} className="glass space-y-4 rounded-2xl p-4 sm:p-5">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t('address')}</span>
            <input
              type="email"
              required
              autoComplete="email"
              maxLength={200}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className={inputClass}
            />
          </label>
          <div className="space-y-1.5">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t('password')}</span>
              <input
                type="password"
                required
                minLength={8}
                maxLength={100}
                autoComplete="off"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className={inputClass}
              />
            </label>
            <a
              href={APP_PASSWORDS_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline sm:min-h-0"
            >
              {t('create')}
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={primaryButton}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('connect')}
            </button>
            <button type="button" onClick={() => setForm(null)} className={ghostButton}>
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : !account ? (
        <button type="button" onClick={() => setForm({ address: '', password: '' })} className={ghostButton}>
          <Mail className="size-4" />
          {t('connectMail')}
        </button>
      ) : (
        <div className="flex items-center gap-1 text-sm">
          <button
            type="button"
            onClick={() => setForm({ address: account.address, password: '' })}
            aria-label={`${t('change', { address: account.address })}. ${status}`}
            className="inline-flex min-h-10 min-w-0 items-center gap-2 rounded-full pr-2 text-left text-muted-foreground transition hover:text-foreground"
          >
            {account.lastError && !running ? (
              <AlertTriangle className="size-4 shrink-0 text-destructive" />
            ) : (
              <Mail className="size-4 shrink-0" />
            )}
            <span role="status" className="min-w-0">{status}</span>
          </button>
          <button
            type="button"
            disabled={busy || running}
            onClick={() => void act(() => sendJson(`${URL}/check`, 'POST', {}))}
            aria-label={t('checkNow')}
            title={t('checkNow')}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-accent/40 hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={`size-4 ${running ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => window.confirm(t('disconnectConfirm')) && void act(() => request(URL, { method: 'DELETE' }))}
            aria-label={t('disconnect')}
            title={t('disconnect')}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-accent/40 hover:text-foreground disabled:opacity-50"
          >
            <Unplug className="size-4" />
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
