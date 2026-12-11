'use client';

import { useCallback, useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Distancia (px) o velocidad (px/ms) a partir de las cuales soltar cierra la hoja. */
const DISMISS_DISTANCE = 110;
const DISMISS_VELOCITY = 0.6;
const EXIT_MS = 200;

/**
 * Diálogo modal: hoja inferior a todo el ancho en móvil (se arrastra hacia
 * abajo para cerrarla) y ventana centrada a partir de `md`.
 *
 * Cierra con Escape, con un toque en el fondo y arrastrando el asa. Bloquea el
 * scroll de la página mientras está abierto.
 */
export function BottomSheet({
  onClose,
  className = 'max-w-md',
  scroll = true,
  children,
}: {
  onClose: () => void;
  /** Ancho máximo en escritorio (`max-w-*`) y cualquier otra clase del panel. */
  className?: string;
  /**
   * `true`: el cuerpo entero hace scroll. `false`: el contenido gestiona su
   * propio scroll (cabecera y pie fijos) y el hijo debe llevar `min-h-0 flex-1`.
   */
  scroll?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; startT: number; lastY: number; lastT: number } | null>(null);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (!closing.current) onClose();
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [close]);

  const setOffset = (dy: number, animated: boolean) => {
    const el = panel.current;
    const bg = backdrop.current;
    if (!el) return;
    // La animación de entrada deja un transform fijado: hay que quitarla.
    el.style.animation = 'none';
    el.style.transition = animated ? `transform ${EXIT_MS}ms ease-out` : 'none';
    el.style.transform = `translateY(${dy}px)`;
    if (bg) {
      bg.style.transition = animated ? `opacity ${EXIT_MS}ms ease-out` : 'none';
      bg.style.opacity = String(Math.max(0, 1 - dy / Math.max(1, el.offsetHeight)));
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startT: e.timeStamp, lastY: e.clientY, lastT: e.timeStamp };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    setOffset(Math.max(0, e.clientY - d.startY), false);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const dy = Math.max(0, e.clientY - d.startY);
    const velocity = (e.clientY - d.startY) / Math.max(1, e.timeStamp - d.startT);
    if (dy > DISMISS_DISTANCE || (dy > 20 && velocity > DISMISS_VELOCITY)) {
      closing.current = true;
      setOffset(panel.current?.offsetHeight ?? window.innerHeight, true);
      window.setTimeout(onClose, EXIT_MS);
    } else {
      setOffset(0, true);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
      <div ref={backdrop} className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={close} />
      <div className="pointer-events-none fixed inset-0 flex items-end justify-center md:items-center md:p-4">
        <div
          ref={panel}
          className={`pointer-events-auto relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-card pb-[env(safe-area-inset-bottom)] shadow-2xl animate-sheet-up md:animate-scale-in md:rounded-2xl md:pb-0 ${className}`}
        >
          {/* Asa: zona de agarre amplia, sólo en móvil. */}
          <div
            className="flex h-8 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing md:hidden"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <div className="h-1.5 w-10 rounded-full bg-border" aria-hidden />
          </div>
          <div
            className={
              scroll
                ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain'
                : 'flex min-h-0 flex-1 flex-col'
            }
          >
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
