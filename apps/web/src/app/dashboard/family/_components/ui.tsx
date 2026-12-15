'use client';

/** Piezas comunes de los formularios y listas de Familia. */

import { startTransition, useActionState, useEffect, useState, useTransition, type ReactNode } from 'react';
import { ChevronRight, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import type { ActionState } from '../actions';
import { card } from './styles';

export const inputClass =
  'w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50';
export const primaryButton =
  'flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-60';
export const ghostButton =
  'flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60';
export const iconButton =
  'flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-40';
export { card };

export type ErrorKey = Parameters<ReturnType<typeof useTranslations<'family.errors'>>>[0];

export function ErrorText({ code, tone = 'error' }: { code?: string; tone?: 'error' | 'warning' }) {
  const t = useTranslations('family.errors');
  if (!code) return null;
  const style =
    tone === 'warning'
      ? 'bg-state-light/15 text-foreground'
      : 'bg-destructive/10 text-destructive';
  return (
    <p role="alert" className={`rounded-md px-3 py-2 text-sm ${style}`}>
      {t(code as ErrorKey)}
    </p>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Como `Field`, para un grupo de casillas o botones (un `label` sólo vale para un control). */
export function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}

export const chipClass =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm transition has-[:checked]:border-primary has-[:checked]:bg-primary/15 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/50';

export function Chip({
  type,
  name,
  value,
  defaultChecked,
  onChange,
  title,
  children,
}: {
  type: 'checkbox' | 'radio';
  name: string;
  value: string;
  defaultChecked?: boolean;
  onChange?: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <label className={chipClass} title={title}>
      <input type={type} name={name} value={value} defaultChecked={defaultChecked} onChange={onChange} className="sr-only" />
      {children}
    </label>
  );
}

/** Interruptor con su texto; toda la fila se puede tocar. */
export function Switch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <span aria-hidden className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-background transition-all ${checked ? 'left-[1.375rem]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

/** Una fila de lista que se toca entera para editarla. */
export function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      {children}
      <span className="sr-only">{label}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

export function Dot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} />;
}

/**
 * Hoja con un formulario que envía a una acción de servidor. Se cierra sola al
 * guardar bien; si hay aviso, se queda para que se lea.
 */
export function FormSheet({
  title,
  action,
  onClose,
  submitLabel,
  footer,
  success,
  children,
}: {
  title: string;
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  onClose: () => void;
  submitLabel?: string;
  /** Acciones secundarias (borrar…), a la izquierda del pie. */
  footer?: ReactNode;
  /** Si se da, al guardar no se cierra: enseña esto (p. ej. el secreto recién creado). */
  success?: (state: ActionState) => ReactNode;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const tc = useTranslations('common');
  const tf = useTranslations('family');

  useEffect(() => {
    if (state.ok && !state.warning && !success) onClose();
    // `success` es una función nueva en cada render: sólo importa cuando cambia el estado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, onClose]);

  return (
    <BottomSheet onClose={onClose}>
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button type="button" onClick={onClose} className={iconButton} aria-label={tf('close')}>
          <X className="size-4" />
        </button>
      </div>
      {success && state.ok ? (
        <div className="space-y-4 p-6">{success(state)}</div>
      ) : (
      /* `action` de React vaciaría los campos tras cada envío, también si falla la validación. */
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => formAction(data));
        }}
        className="space-y-4 p-6"
      >
        <ErrorText code={state.error} />
        <ErrorText code={state.warning} tone="warning" />
        {children}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div>{footer}</div>
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={onClose} className={ghostButton}>
              {state.warning ? tf('close') : tc('cancel')}
            </button>
            {!state.warning && (
              <button type="submit" disabled={pending} className={primaryButton}>
                {pending && <Loader2 className="size-4 animate-spin" />}
                {submitLabel ?? tc('save')}
              </button>
            )}
          </div>
        </div>
      </form>
      )}
    </BottomSheet>
  );
}

/** Ejecuta una acción suelta (marcar, borrar…) guardando el último error. */
export function useRunAction() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | undefined>();
  const [warning, setWarning] = useState<string | undefined>();
  const run = (action: () => Promise<ActionState>, confirmText?: string, onDone?: () => void) => {
    if (confirmText && !window.confirm(confirmText)) return false;
    start(async () => {
      const result = await action();
      setError(result.error);
      setWarning(result.warning);
      if (result.ok) onDone?.();
    });
    return true;
  };
  return { run, pending, error, warning };
}
