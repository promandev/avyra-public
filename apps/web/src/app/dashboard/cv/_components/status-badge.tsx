'use client';

import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { isRunning, type PostingStatus } from './api';

/**
 * Estado de una oferta. Generándose va en `primary` (es la app trabajando, no
 * un aparato de la casa: los colores de estado del hogar no se usan aquí).
 */
export function StatusBadge({ status }: { status: PostingStatus }) {
  const t = useTranslations('cv.status');
  const tone =
    status === 'failed'
      ? 'bg-destructive/10 text-destructive'
      : isRunning(status)
        ? 'bg-primary/10 text-primary'
        : 'bg-muted text-muted-foreground';
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>
      {isRunning(status) && <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />}
      {t(status)}
    </span>
  );
}
