'use client';

import { useState, useTransition } from 'react';
import { LayoutGrid, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import {
  DOMOTICS_SECTIONS,
  HOUSEHOLD_SECTIONS,
  allowedSections,
  type HouseholdSection,
  type ViewerSectionsError,
} from '@/lib/household-sections';

export type SaveViewerSections = (allowed: HouseholdSection[]) => Promise<{ error?: ViewerSectionsError }>;

const HOME_SECTIONS = HOUSEHOLD_SECTIONS.filter((s) => !DOMOTICS_SECTIONS.includes(s));

/** "7 de 9 secciones" o "Todas las secciones", bajo el nombre de cada viewer. */
export function ViewerSectionsSummary({ denied }: { denied: string[] }) {
  const t = useTranslations('sections');
  const count = allowedSections('viewer', denied, false).length;
  return (
    <span>
      {count === HOUSEHOLD_SECTIONS.length
        ? t('summaryAll')
        : t('summarySome', { count, total: HOUSEHOLD_SECTIONS.length })}
    </span>
  );
}

/**
 * Botón "Secciones" y su hoja: qué secciones del hogar puede abrir un miembro de
 * solo lectura. Lo usan Miembros (propietario) y el panel de admin (super admin);
 * cada uno pasa su propia acción de guardado.
 */
export function ViewerSectionsButton({
  memberName,
  denied,
  save,
}: {
  memberName: string;
  denied: string[];
  save: SaveViewerSections;
}) {
  const t = useTranslations('sections');
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
        title={t('title', { name: memberName })}
      >
        <LayoutGrid className="size-4" />
        <span className="hidden sm:inline">{t('button')}</span>
      </button>
      {open && (
        <ViewerSectionsSheet memberName={memberName} denied={denied} save={save} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function ViewerSectionsSheet({
  memberName,
  denied,
  save,
  onClose,
}: {
  memberName: string;
  denied: string[];
  save: SaveViewerSections;
  onClose: () => void;
}) {
  const t = useTranslations('sections');
  const tn = useTranslations('nav');
  const tc = useTranslations('common');
  const [allowed, setAllowed] = useState<Set<HouseholdSection>>(
    () => new Set(allowedSections('viewer', denied, false)),
  );
  const [error, setError] = useState<ViewerSectionsError | null>(null);
  const [pending, startTransition] = useTransition();

  const toggle = (section: HouseholdSection) =>
    setAllowed((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await save(HOUSEHOLD_SECTIONS.filter((s) => allowed.has(s)));
      if (result.error) setError(result.error);
      else onClose();
    });

  const group = (label: string, sections: readonly HouseholdSection[]) => (
    <fieldset className="space-y-1">
      <legend className="mb-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">{label}</legend>
      {sections.map((section) => {
        const on = allowed.has(section);
        return (
          <div key={section} className="flex min-h-11 items-center gap-3">
            <span className="min-w-0 flex-1 text-sm">{tn(section)}</span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={tn(section)}
              onClick={() => toggle(section)}
              disabled={pending}
              className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
                on ? 'bg-primary' : 'bg-muted-foreground/30'
              }`}
            >
              <span
                className={`absolute top-0.5 size-5 rounded-full bg-background transition-all ${
                  on ? 'left-[1.375rem]' : 'left-0.5'
                }`}
              />
            </button>
          </div>
        );
      })}
    </fieldset>
  );

  return (
    <BottomSheet onClose={onClose} className="max-w-md">
      <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
        <h2 className="min-w-0 truncate text-lg font-semibold">{t('title', { name: memberName })}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={tc('close')}
          className="rounded-md p-1 text-muted-foreground transition hover:bg-accent"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="space-y-5 p-6">
        <p className="text-sm text-muted-foreground">{t('note')}</p>

        {group(tn('domotics'), DOMOTICS_SECTIONS)}
        {group(t('groupHome'), HOME_SECTIONS)}

        {allowed.size === 0 && <p className="text-sm text-muted-foreground">{t('noneWarning')}</p>}

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {t(`errors.${error}`)}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-4 py-2 text-sm text-muted-foreground transition hover:bg-accent"
          >
            {tc('cancel')}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className="flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {pending && <Loader2 className="size-4 animate-spin" />}
            {pending ? tc('saving') : tc('save')}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
