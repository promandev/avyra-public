'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronsUpDown, LogOut, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { HouseholdRole } from '@pradomotica/db';

import { LocaleMenuItems } from '@/components/locale-switcher';
import { initialsFor } from '@/lib/initials';

const ITEM =
  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground disabled:opacity-50';

const SEPARATOR = <div role="separator" className="my-1 h-px bg-border/60" />;

const menuItems = (menu: HTMLElement | null) =>
  Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);

/**
 * Ficha de cuenta del pie de la barra: quién eres y qué papel tienes en el
 * hogar activo. Al pulsarla abre hacia arriba un menú con el correo, la
 * cuenta, el idioma y la salida. Es un menú, no un diálogo: por eso no usa
 * `BottomSheet`.
 */
export function AccountMenu({
  name,
  email,
  role,
  logoutAction,
  onNavigate,
}: {
  name: string;
  email: string;
  /** Papel en el hogar activo; sin hogar no se muestra. */
  role: HouseholdRole | null;
  logoutAction: () => Promise<void>;
  /** Cierra el cajón móvil al ir a otra página. */
  onNavigate?: () => void;
}) {
  const t = useTranslations('nav');
  const ta = useTranslations('auth');
  const tr = useTranslations('members');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const display = name.trim() || email;
  const roleLabel = role ? tr(`roles.${role}`) : null;

  // Al abrir, el foco va a la primera opción, como en cualquier menú.
  useEffect(() => {
    if (open) menuItems(menuRef.current)[0]?.focus();
  }, [open]);

  // Un toque fuera lo cierra sin robar el foco a lo que se haya tocado.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const items = menuItems(menuRef.current);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative border-t border-border/60 pt-3">
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`${t('account')}: ${email}`}
          onKeyDown={onMenuKeyDown}
          className="absolute inset-x-0 bottom-full z-20 mb-2 animate-fade-in rounded-xl border border-border/60 bg-card p-1.5 shadow-xl"
        >
          {/* El correo ya va en la etiqueta del menú; aquí es sólo para verlo. */}
          <p aria-hidden="true" className="truncate px-2.5 pb-1.5 pt-1 text-xs text-muted-foreground" title={email}>
            {email}
          </p>
          {SEPARATOR}
          <Link
            href="/dashboard/settings"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
            className={ITEM}
          >
            <UserRound className="size-4 shrink-0" />
            {t('myAccount')}
          </Link>
          {SEPARATOR}
          <p aria-hidden="true" className="px-2.5 pb-0.5 pt-1 text-[11px] uppercase tracking-wide text-muted-foreground/80">
            {t('language')}
          </p>
          <LocaleMenuItems itemClassName={ITEM} onDone={close} />
          {SEPARATOR}
          <form action={logoutAction}>
            <button type="submit" role="menuitem" className={ITEM}>
              <LogOut className="size-4 shrink-0" />
              {ta('logout')}
            </button>
          </form>
        </div>
      )}

      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[13px] font-semibold text-primary ring-1 ring-primary/25"
        >
          {initialsFor(name, email)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-foreground">{display}</span>
          {roleLabel && <span className="block truncate text-xs text-muted-foreground">{roleLabel}</span>}
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </div>
  );
}
