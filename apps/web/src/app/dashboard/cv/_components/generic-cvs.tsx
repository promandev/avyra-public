'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download, Loader2, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ApiError, sendJson } from './api';

export interface GenericCv {
  lang: 'es' | 'en';
  id: string;
}

/** Descarga del CV genérico: se rehace en el servidor si el banco ha cambiado. */
export function GenericCvs({ items }: { items: GenericCv[] }) {
  const t = useTranslations('cv.generic');
  const tErrors = useTranslations('cv.errors');
  const [preparing, setPreparing] = useState<GenericCv['lang'] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async (lang: GenericCv['lang']) => {
    if (preparing) return;
    setPreparing(lang);
    setError(null);
    try {
      const { fileId } = await sendJson<{ fileId: string }>(`/api/cv/generic/${lang}`, 'POST', {});
      const link = document.createElement('a');
      link.href = `/api/cv/files/${fileId}`;
      link.download = '';
      document.body.append(link);
      link.click();
      link.remove();
    } catch (err) {
      const code = err instanceof ApiError && tErrors.has(err.code) ? err.code : 'unreachable';
      setError(tErrors(code));
    } finally {
      setPreparing(null);
    }
  };

  return (
    <section aria-labelledby="cv-generic-title" className="mb-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="cv-generic-title" className="mr-1 text-sm font-medium">
          {t('title')}
        </h2>
        {items.map(({ lang, id }) => (
          <div key={lang} className="inline-flex overflow-hidden rounded-full border border-border/60">
            <button
              type="button"
              onClick={() => void download(lang)}
              disabled={preparing !== null}
              aria-label={t('download', { language: t(`lang.${lang}`) })}
              className="inline-flex min-h-10 items-center gap-1.5 pl-3 pr-2.5 text-sm transition hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8 sm:pl-3.5 sm:pr-3"
            >
              {preparing === lang ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {/* En móvil, la abreviatura: con el nombre entero los dos botones no caben en una línea. */}
              <span className="uppercase sm:hidden">{lang}</span>
              <span className="hidden sm:inline">{t(`lang.${lang}`)}</span>
            </button>
            <Link
              href={`/dashboard/cv/${id}`}
              aria-label={t('edit', { language: t(`lang.${lang}`) })}
              className="inline-flex min-w-10 items-center justify-center border-l border-border/60 text-muted-foreground transition hover:bg-accent/40 hover:text-foreground"
            >
              <Pencil className="size-3.5" />
            </Link>
          </div>
        ))}
        <span role="status" className="sr-only">
          {preparing ? t('preparing') : ''}
        </span>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
