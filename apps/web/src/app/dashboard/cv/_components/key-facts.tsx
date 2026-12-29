'use client';

import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cardClass, readingText, secondaryButton, type PostingDetail } from './api';

const label = 'text-xs font-medium uppercase tracking-wide text-muted-foreground';

/** Lo importante de la oferta de un vistazo. Lo que escribió el dueño manda sobre lo leído. */
export function KeyFacts({ detail, disabled, onRetry }: { detail: PostingDetail; disabled: boolean; onRetry: () => void }) {
  const t = useTranslations('cv.detail.facts');
  const tErrors = useTranslations('cv.errors');
  const { facts, factsError } = detail;

  if (!facts && !factsError) {
    return (
      <section className={`${cardClass} flex items-center gap-3 ${readingText}`} aria-live="polite">
        <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
        <p>{t('pending')}</p>
      </section>
    );
  }
  if (!facts) {
    const code = factsError ?? 'failed';
    return (
      <section className={`${cardClass} space-y-3 ${readingText}`}>
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-1 size-4 shrink-0 text-destructive" />
          <span>{t('failed', { reason: tErrors.has(code) ? tErrors(code) : code })}</span>
        </p>
        <button type="button" disabled={disabled} onClick={onRetry} className={secondaryButton}>
          <RefreshCw className="size-4" />
          {t('retry')}
        </button>
      </section>
    );
  }

  const rows = [
    ['company', detail.company || facts.company],
    ['location', detail.location || facts.location],
    ['workMode', facts.workMode],
    ['salary', facts.salary],
  ] as const;

  return (
    <section className={`${cardClass} space-y-5 [overflow-wrap:anywhere] ${readingText}`}>
      <h2 className="font-semibold">{t('title')}</h2>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt className={label}>{t(key)}</dt>
            <dd className={`mt-0.5 ${value ? 'font-medium' : 'text-muted-foreground'}`}>{value || t('missing')}</dd>
          </div>
        ))}
      </dl>
      {facts.technologies.length > 0 && (
        <div>
          <h3 className={label}>{t('technologies')}</h3>
          <ul className="mt-1.5 columns-2 list-disc gap-x-8 space-y-0.5 pl-5 sm:columns-3 [&>li]:break-inside-avoid">
            {facts.technologies.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {facts.highlights.length > 0 && (
        <div>
          <h3 className={label}>{t('highlights')}</h3>
          <ul className="mt-1.5 max-w-[70ch] list-disc space-y-1 pl-5">
            {facts.highlights.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
