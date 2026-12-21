'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { CloudRain, Maximize2, Pause, Play, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { BottomSheet } from '@/components/bottom-sheet';
import type { RadarFrames } from '@/lib/weather-types';

const RadarMap = dynamic(() => import('./radar-map'), {
  ssr: false,
  loading: () => <div className="size-full animate-pulse bg-foreground/5" />,
});

const FRAME_MS = 500;
const LAST_FRAME_HOLD_MS = 1500;

/**
 * Animación de los fotogramas: avanza cada medio segundo, se detiene un poco
 * más en el último (el más reciente) y se para con la pestaña oculta.
 */
function useFrameAnimation(count: number, playing: boolean) {
  const [index, setIndex] = useState(Math.max(0, count - 1));
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (!playing || !visible || count < 2) return;
    const timer = setTimeout(
      () => setIndex((i) => (i + 1) % count),
      index === count - 1 ? LAST_FRAME_HOLD_MS : FRAME_MS,
    );
    return () => clearTimeout(timer);
  }, [playing, visible, count, index]);

  return [index, setIndex] as const;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function usePrefersReducedMotion() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED_MOTION);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

/** Segundos Unix → "HH:MM" en la hora local del hogar. */
const frameTime = (seconds: number, offset: number) =>
  new Date((seconds + offset) * 1000).toISOString().slice(11, 16);

export function RadarCard({
  latitude,
  longitude,
  utcOffsetSeconds,
  radar,
}: {
  latitude: number;
  longitude: number;
  utcOffsetSeconds: number;
  radar: RadarFrames | null;
}) {
  const t = useTranslations('weather.section.radar');
  const [open, setOpen] = useState(false);
  const reduced = usePrefersReducedMotion();
  const count = radar?.frames.length ?? 0;

  // La vista previa se anima sola salvo con movimiento reducido o con la hoja abierta.
  const [previewIndex] = useFrameAnimation(count, !reduced && !open);
  const [playing, setPlaying] = useState(true);
  const [sheetIndex, setSheetIndex] = useFrameAnimation(count, open && playing);

  const last = radar?.frames[count - 1];

  return (
    <>
      {/*
        La vista previa no captura gestos (el mapa no es interactivo y tiene
        `pointer-events-none`): pasar el dedo por encima desplaza la página.
        Toda la tarjeta es el botón que abre el mapa grande.
      */}
      <button
        type="button"
        onClick={() => {
          // Con «reducir movimiento» el mapa ampliado se abre en pausa; se puede reproducir a mano.
          setPlaying(!reduced);
          setOpen(true);
        }}
        aria-label={t('open')}
        className="glass group relative col-span-2 min-h-[18rem] overflow-hidden rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 lg:row-span-2"
      >
        <RadarMap
          latitude={latitude}
          longitude={longitude}
          radar={radar}
          frameIndex={previewIndex}
          interactive={false}
          className="pointer-events-none absolute inset-0 z-0"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] flex items-start justify-between gap-3 bg-gradient-to-b from-card/90 via-card/60 to-transparent p-4">
          <div>
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <CloudRain className="size-3.5" aria-hidden="true" />
              {t('title')}
            </h3>
            <p className="tnum mt-1 text-sm font-medium">
              {radar && radar.frames[previewIndex]
                ? t('frameAt', { time: frameTime(radar.frames[previewIndex]!.time, utcOffsetSeconds) })
                : t('unavailable')}
            </p>
          </div>
          <span className="rounded-full bg-card/80 p-2 text-muted-foreground transition-colors group-hover:text-foreground">
            <Maximize2 className="size-4" aria-hidden="true" />
          </span>
        </div>
      </button>

      {open && (
        <BottomSheet onClose={() => setOpen(false)} className="md:max-w-5xl" scroll={false}>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-3 px-5 pb-3 md:pt-4">
              <div>
                <h2 className="text-base font-semibold">{t('title')}</h2>
                <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('close')}
                className="rounded-full p-2 text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="relative h-[60dvh] min-h-[18rem] md:h-[65vh]">
              <RadarMap
                latitude={latitude}
                longitude={longitude}
                radar={radar}
                frameIndex={sheetIndex}
                interactive
                className="absolute inset-0 z-0"
              />
              {!radar && (
                <p className="absolute inset-x-0 top-3 z-[500] mx-auto w-max rounded-full bg-card/90 px-3 py-1.5 text-xs font-medium shadow">
                  {t('unavailable')}
                </p>
              )}
            </div>

            {radar && count > 0 && (
              <div className="flex items-center gap-3 px-5 py-4">
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? t('pause') : t('play')}
                  className="rounded-full bg-primary p-2.5 text-primary-foreground transition hover:opacity-90"
                >
                  {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={count - 1}
                  value={sheetIndex}
                  onChange={(e) => {
                    setPlaying(false);
                    setSheetIndex(Number(e.target.value));
                  }}
                  aria-label={t('scrubber')}
                  className="flex-1 accent-primary"
                />
                <span className="tnum w-12 text-right text-sm font-medium">
                  {frameTime(radar.frames[sheetIndex]?.time ?? last!.time, utcOffsetSeconds)}
                </span>
              </div>
            )}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
