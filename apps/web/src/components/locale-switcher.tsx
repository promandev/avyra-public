'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { locales } from '@/i18n/config';
import { setLocale } from './locale-actions';

/**
 * Idiomas como opciones de un menú (`menuitemradio`). Vive dentro del menú de
 * la ficha de cuenta; `onDone` lo cierra cuando el cambio ya se ha aplicado.
 */
export function LocaleMenuItems({ onDone, itemClassName }: { onDone?: () => void; itemClassName: string }) {
  const locale = useLocale();
  const t = useTranslations('locale');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function choose(next: string) {
    if (next === locale) {
      onDone?.();
      return;
    }
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
      onDone?.();
    });
  }

  return (
    <div role="group" aria-label={t('switchLocale')}>
      {locales.map((loc) => (
        <button
          key={loc}
          type="button"
          role="menuitemradio"
          aria-checked={loc === locale}
          disabled={isPending}
          onClick={() => choose(loc)}
          className={itemClassName}
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            {loc === locale && <Check className="size-3.5 text-primary" />}
          </span>
          <span>{t(loc)}</span>
        </button>
      ))}
    </div>
  );
}
