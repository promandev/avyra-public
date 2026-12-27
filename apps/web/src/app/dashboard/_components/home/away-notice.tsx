'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Luggage } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { AwayView } from '@/lib/away-mode-logic';
import { AwayProblems, AwaySheet, useAwaySummary } from '../away-sheet';

/** Mientras algo está pendiente, el servidor reintenta cada minuto: el aviso lo sigue. */
const REFRESH_MS = 20_000;

/**
 * Aviso de la portada de que «Fuera de casa» está puesto. Apagado no se pinta: se
 * activa y se configura desde la barra lateral. Un viewer sólo ve que está puesto.
 */
export function AwayNotice({ view, canManage }: { view: AwayView; canManage: boolean }) {
  const t = useTranslations('dashboard.away');
  const router = useRouter();
  const summary = useAwaySummary(view.settings);
  const [open, setOpen] = useState(false);

  const restoring = view.status === 'restoring';
  const problems = canManage && (view.pending.length > 0 || view.camerasOffline.length > 0);
  const follow = restoring || problems;

  useEffect(() => {
    if (!follow) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [follow, router]);

  return (
    <section aria-label={t('title')} className="surface rounded-3xl px-5 py-4 outline outline-1 -outline-offset-1 outline-primary/60">
      <div className="flex items-center gap-3">
        <Luggage className="size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1" role="status">
          <h2 className="font-medium leading-snug">{restoring ? t('title') : t('titleOn')}</h2>
          <p className="text-sm leading-snug text-muted-foreground">
            {restoring ? t('restoring') : canManage ? summary : t('on')}
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="-mr-2 min-h-11 shrink-0 rounded-xl px-2 text-sm font-medium text-primary transition hover:underline"
          >
            {t('manage')}
          </button>
        )}
      </div>
      {problems && (
        <div className="mt-3 border-t border-border/70 pt-3">
          <AwayProblems view={view} />
        </div>
      )}
      {open && <AwaySheet view={view} onClose={() => setOpen(false)} />}
    </section>
  );
}
