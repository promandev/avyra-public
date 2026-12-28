'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { readingText } from './api';

/**
 * Texto largo plegado a unas líneas, con un botón para verlo entero que sólo
 * sale si de verdad no cabe. Se mide con un ResizeObserver porque en una
 * pestaña oculta el texto no tiene tamaño hasta que se abre.
 */
export function FoldedText({ text, lines, className = '' }: { text: string; lines: number; className?: string }) {
  const t = useTranslations('cv.folded');
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => {
      if (el.clientHeight > 0) setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [open, text, lines]);

  return (
    <div>
      <p
        ref={ref}
        className={`max-w-[70ch] whitespace-pre-wrap [overflow-wrap:anywhere] ${readingText} ${className}`}
        style={open ? undefined : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }}
      >
        {text}
      </p>
      {overflows && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-ml-1 mt-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-medium text-primary sm:min-h-8"
        >
          {t(open ? 'less' : 'more')}
          <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
}
