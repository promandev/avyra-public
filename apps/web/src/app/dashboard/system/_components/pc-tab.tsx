'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Monitor, MonitorOff, Moon, Power, PowerOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import type { PcAction, PcStatus } from '@/lib/pc-power';
import { postJson, request, usePoll } from './shared';

const POLL_MS = 5_000;
/** Con una acción en marcha se mira más a menudo. */
const PENDING_POLL_MS = 2_000;

const ERROR_CODES = [
  'busy',
  'offline',
  'nothing_to_cancel',
  'ssh_failed',
  'refused',
  'timeout',
  'send_failed',
  'unavailable',
  'not_configured',
] as const;
type ErrorCode = (typeof ERROR_CODES)[number] | 'unknown';
const errorCode = (err: unknown): ErrorCode =>
  ERROR_CODES.find((code) => code === (err as Error).message) ?? 'unknown';

const button =
  'flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50';
const primary = `${button} bg-primary text-primary-foreground hover:opacity-90`;
const outline = `${button} border border-border hover:bg-accent/40`;
const danger = `${button} border border-destructive/50 text-destructive hover:bg-destructive/10`;

/** Cuenta atrás local entre sondeo y sondeo. */
function useCountdown(seconds: number | null, stamp: unknown): number {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    if (seconds === null) return;
    const end = Date.now() + seconds * 1000;
    const tick = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [seconds, stamp]);
  return left;
}

export function PcTab({ notify }: { notify: (notice: { kind: 'error'; text: string }) => void }) {
  const t = useTranslations('system.pc');
  const [status, setStatus] = useState<PcStatus | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [sending, setSending] = useState<PcAction | null>(null);
  const [confirming, setConfirming] = useState<'suspend' | 'shutdown' | null>(null);
  /** Sube con cada acción: descarta los sondeos que salieron antes de ella. */
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = generation.current;
    try {
      const next = await request<PcStatus>('/api/system/pc');
      if (mine !== generation.current) return;
      setStatus(next);
      setError(null);
    } catch (err) {
      if (mine !== generation.current) return;
      setStatus(null);
      setError(errorCode(err));
    }
  }, []);

  const pending = status?.pending ?? null;
  usePoll(load, pending ? PENDING_POLL_MS : POLL_MS, sending === null);
  const left = useCountdown(pending ? pending.remainingSeconds : null, status);

  const act = async (action: PcAction) => {
    setConfirming(null);
    setSending(action);
    generation.current++;
    try {
      setStatus(await postJson<PcStatus>('/api/system/pc', { action }));
      setError(null);
    } catch (err) {
      notify({ kind: 'error', text: t('error', { reason: t(`errors.${errorCode(err)}`) }) });
    } finally {
      generation.current++;
      setSending(null);
    }
  };

  const online = status?.online ?? false;
  const idle = status !== null && !pending && sending === null;
  const spinner = <Loader2 className="size-4 animate-spin" aria-hidden />;

  let pendingText: string | null = null;
  if (pending?.action === 'wake') pendingText = t('pendingWake', { seconds: left });
  else if (pending?.action === 'suspend') pendingText = t('pendingSuspend');
  else if (pending) pendingText = left > 0 ? t('pendingShutdown', { seconds: left }) : t('pendingShutdownNow');

  const failedText =
    status?.failed === 'wake'
      ? t('failedWake')
      : status?.failed === 'suspend'
        ? t('failedSuspend')
        : status?.failed === 'shutdown'
          ? t('failedShutdown')
          : null;

  const heading = error
    ? t(error === 'not_configured' ? 'notConfigured' : 'unavailable')
    : status
      ? t(online ? 'on' : 'off')
      : '…';
  const hint = error
    ? t(error === 'not_configured' ? 'notConfiguredHint' : 'unavailableHint')
    : status && !online && !pending
      ? t('offHint')
      : null;

  return (
    <section className="glass max-w-xl rounded-2xl p-5">
      <h2 className="text-sm text-muted-foreground">{t('title')}</h2>
      <div className="mt-2 flex items-center gap-3" role="status">
        {error ? (
          <AlertTriangle className="size-7 shrink-0 text-state-heat-fg" aria-hidden />
        ) : online ? (
          <Monitor className="size-7 shrink-0 text-state-live" aria-hidden />
        ) : (
          <MonitorOff className="size-7 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <p className="text-2xl font-semibold">{heading}</p>
      </div>
      {hint && <p className="mt-2 text-sm text-muted-foreground">{hint}</p>}
      {pendingText && (
        <p className="mt-3 flex items-center gap-2 text-sm tabular-nums">
          {spinner}
          {pendingText}
        </p>
      )}
      {failedText && (
        <p className="mt-3 rounded-md border border-state-heat/50 bg-state-heat/10 px-3 py-2 text-sm">{failedText}</p>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {pending?.action === 'shutdown' && left > 0 ? (
          <button type="button" className={primary} disabled={sending !== null} onClick={() => act('cancel')}>
            {sending === 'cancel' && spinner}
            {t('cancel')}
          </button>
        ) : (
          <>
            <button type="button" className={online ? outline : primary} disabled={!idle || online} onClick={() => act('wake')}>
              {sending === 'wake' ? spinner : <Power className="size-4" aria-hidden />}
              {t('wake')}
            </button>
            <button
              type="button"
              className={online ? primary : outline}
              disabled={!idle || !online}
              onClick={() => setConfirming('suspend')}
            >
              {sending === 'suspend' ? spinner : <Moon className="size-4" aria-hidden />}
              {t('suspend')}
            </button>
            <button type="button" className={danger} disabled={!idle || !online} onClick={() => setConfirming('shutdown')}>
              {sending === 'shutdown' ? spinner : <PowerOff className="size-4" aria-hidden />}
              {t('shutdown')}
            </button>
          </>
        )}
      </div>

      {confirming && (
        <BottomSheet onClose={() => setConfirming(null)}>
          <div className="p-5">
            <h3 className="text-lg font-semibold">{t(`${confirming}Title`)}</h3>
            {confirming === 'suspend' && <p className="mt-1 text-xs font-medium text-state-live">{t('recommended')}</p>}
            <p className="mt-2 text-sm text-muted-foreground">{t(`${confirming}Body`)}</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" className={outline} onClick={() => setConfirming(null)}>
                {t('back')}
              </button>
              {confirming === 'shutdown' && (
                <button type="button" className={outline} onClick={() => act('suspend')}>
                  {t('suspendInstead')}
                </button>
              )}
              <button
                type="button"
                autoFocus={confirming === 'suspend'}
                className={confirming === 'shutdown' ? danger : primary}
                onClick={() => act(confirming)}
              >
                {t(confirming)}
              </button>
            </div>
          </div>
        </BottomSheet>
      )}
    </section>
  );
}
