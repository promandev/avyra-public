'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Umbrella } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { wmoToEmoji, wmoToKey } from '@/lib/weather-codes';
import type { HourlyPoint } from '@/lib/weather-types';

// ─── Geometry constants (SVG user units) ─────────────────────────────────────

/** Ancho mínimo del gráfico; por debajo se desplaza en horizontal. */
const MIN_W = 720;
const H = 240;
const PAD_L = 28;
const PAD_R = 28;
const PAD_TOP = 44; // room for temperature labels above the curve
const AXIS_Y = H - 40; // baseline where hour labels + rain bars sit
const RAIN_MAX_H = 56; // max pixel height of a 100 % rain bar

/**
 * Con el dedo, un toque rápido selecciona la hora y un deslizamiento desplaza
 * el gráfico como siempre. Para recorrer las horas arrastrando hay que
 * mantener pulsado un instante: así el gesto de desplazar no se pierde.
 */
const HOLD_MS = 250;
const MOVE_SLOP_PX = 8;

interface Pt {
  x: number;
  y: number;
}

/**
 * Builds a smooth (Catmull-Rom → cubic-bezier) path through the given points,
 * giving the temperature curve its rounded, bell-like shape.
 */
function smoothPath(pts: Pt[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;

  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

interface WeatherDayChartProps {
  points: HourlyPoint[];
  /** Local "now" timestamp, e.g. "2026-05-31T14:30" — highlights the current hour. */
  currentTime: string;
  /** Accessible name of the chart. Defaults to the "today" chart title. */
  title?: string;
  /** Marca la hora actual. Sólo tiene sentido en el gráfico de hoy. */
  showNow?: boolean;
  /**
   * Dibuja al ancho real del contenedor en vez de escalar un lienzo de 720:
   * en una tarjeta ancha el gráfico se alarga y los textos mantienen su tamaño.
   * La portada no lo usa para que su tarjeta no cambie.
   */
  fluid?: boolean;
}

export function WeatherDayChart({ points, currentTime, title, showNow = true, fluid = false }: WeatherDayChartProps) {
  const t = useTranslations('weather');
  const locale = useLocale();
  const gradId = useId();
  const rainGradId = useId();
  const liveId = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  const [measuredW, setMeasuredW] = useState(MIN_W);
  const W = fluid ? measuredW : MIN_W;
  useEffect(() => {
    const el = plotRef.current;
    if (!fluid || !el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasuredW(Math.max(MIN_W, Math.round(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fluid]);

  // La selección guarda a qué serie pertenece: si cambia el día mostrado, la
  // hora elegida en el anterior deja de valer sin tener que borrarla a mano.
  const pointsKey = points[0]?.time ?? '';
  const [selection, setSelection] = useState<{ key: string; index: number } | null>(null);
  const selected = selection && selection.key === pointsKey ? selection.index : null;
  const setSelected = useCallback(
    (index: number | null) => setSelection(index === null ? null : { key: pointsKey, index }),
    [pointsKey],
  );

  // Estado del gesto táctil. En refs: cambia a cada evento y no debe repintar.
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    moved: boolean;
    scrubbing: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const scrubbingRef = useRef(false);

  // ── Current-hour anchor ─────────────────────────────────────────────────────
  // Se calcula antes del early-return para no romper el orden de los hooks.
  const currentHourKey = currentTime.slice(0, 13);
  const nowIdx = showNow ? points.findIndex((p) => p.time.slice(0, 13) === currentHourKey) : -1;

  // En móvil el gráfico no cabe entero y se desplaza. Al abrirlo lo dejamos
  // centrado en la hora actual: de nada sirve empezar mirando la madrugada
  // cuando son las siete de la tarde.
  //
  // No basta con hacerlo una vez al montar. En ese instante el contenedor
  // puede no tener todavía su ancho definitivo (la tarjeta entra con una
  // animación, y la fuente puede seguir cargando), así que `scrollWidth` y
  // `clientWidth` mienten y el cálculo sale mal o se descarta por creer que
  // no hay desbordamiento. Se reintenta tras el primer fotograma y se observa
  // el tamaño hasta lograrlo, momento en el que se deja de mirar para no
  // pelear con el dedo del usuario.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || points.length < 2) return;

    let done = false;

    const place = () => {
      if (done) return;
      const overflow = el.scrollWidth - el.clientWidth;
      if (overflow <= 4) return; // cabe entero: no hay nada que centrar
      if (nowIdx < 0) {
        // Otro día: se vuelve al principio para empezar por la madrugada.
        el.scrollLeft = 0;
        done = true;
        return;
      }
      const ratio = (PAD_L + (nowIdx / (points.length - 1)) * (W - PAD_L - PAD_R)) / W;
      const target = ratio * el.scrollWidth - el.clientWidth / 2;
      el.scrollLeft = Math.min(Math.max(target, 0), overflow);
      done = true;
    };

    place();
    const raf = requestAnimationFrame(place);
    const observer = new ResizeObserver(place);
    observer.observe(el);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [nowIdx, points.length, pointsKey, W]);

  // ── Pointer → hour ────────────────────────────────────────────────────────
  const hourAt = useCallback(
    (clientX: number): number | null => {
      const el = plotRef.current;
      if (!el || points.length < 2) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) return null;
      const x = ((clientX - rect.left) / rect.width) * W;
      const step = (W - PAD_L - PAD_R) / (points.length - 1);
      const i = Math.round((x - PAD_L) / step);
      return Math.min(points.length - 1, Math.max(0, i));
    },
    [points.length, W],
  );

  // Mientras se recorre con el dedo, el desplazamiento nativo queda bloqueado.
  // El escuchador tiene que existir desde el principio y no ser pasivo: si se
  // añade a mitad de gesto, el navegador ya ha decidido que el toque no se
  // puede cancelar y lo ignora.
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (scrubbingRef.current && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  // Una hora fijada con el dedo se suelta al tocar fuera del gráfico.
  useEffect(() => {
    if (selected === null) return;
    const onDown = (e: PointerEvent) => {
      if (!plotRef.current?.contains(e.target as Node)) setSelected(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [selected, setSelected]);

  useEffect(
    () => () => {
      if (gesture.current?.timer) clearTimeout(gesture.current.timer);
    },
    [],
  );

  const endGesture = () => {
    if (gesture.current?.timer) clearTimeout(gesture.current.timer);
    gesture.current = null;
    scrubbingRef.current = false;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    endGesture();
    const g = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      scrubbing: false,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    g.timer = setTimeout(() => {
      if (gesture.current !== g || g.moved) return;
      g.scrubbing = true;
      scrubbingRef.current = true;
      setSelected(hourAt(g.x));
    }, HOLD_MS);
    gesture.current = g;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') {
      setSelected(hourAt(e.clientX));
      return;
    }
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.scrubbing) {
      setSelected(hourAt(e.clientX));
      return;
    }
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > MOVE_SLOP_PX) {
      // Es un desplazamiento: se deja al navegador y no se selecciona nada.
      g.moved = true;
      if (g.timer) clearTimeout(g.timer);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const g = gesture.current;
    if (g && g.id === e.pointerId && !g.scrubbing && !g.moved) {
      // Toque: fija la hora hasta que se toque fuera.
      setSelected(hourAt(e.clientX));
    }
    endGesture();
  };

  const onPointerLeave = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') setSelected(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = points.length - 1;
    const from = selected ?? (nowIdx >= 0 ? nowIdx : null);
    let next: number | null | undefined;
    switch (e.key) {
      case 'ArrowRight':
        next = from === null ? 0 : Math.min(last, from + 1);
        break;
      case 'ArrowLeft':
        next = from === null ? 0 : Math.max(0, from - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case 'Escape':
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault();
    setSelected(next);
  };

  if (points.length < 2) return null;

  // ── Scales ────────────────────────────────────────────────────────────────
  const temps = points.map((p) => p.temperature);
  let minT = Math.min(...temps);
  let maxT = Math.max(...temps);
  if (minT === maxT) {
    // Flat day — give the curve a little breathing room
    minT -= 1;
    maxT += 1;
  }
  const span = maxT - minT;

  const innerW = W - PAD_L - PAD_R;
  const stepX = innerW / (points.length - 1);
  const xOf = (i: number) => PAD_L + i * stepX;
  const yOf = (temp: number) => PAD_TOP + (1 - (temp - minT) / span) * (AXIS_Y - PAD_TOP);

  const curve: Pt[] = points.map((p, i) => ({ x: xOf(i), y: yOf(p.temperature) }));
  const linePath = smoothPath(curve);
  const areaPath = `${linePath} L ${curve[curve.length - 1]!.x} ${AXIS_Y} L ${curve[0]!.x} ${AXIS_Y} Z`;

  // ── Min / max markers ───────────────────────────────────────────────────────
  const maxIdx = temps.indexOf(Math.max(...temps));
  const minIdx = temps.indexOf(Math.min(...temps));

  const hasRain = points.some((p) => p.precipitationProbability > 0);

  // ── Selection ─────────────────────────────────────────────────────────────
  const sel = selected !== null ? points[selected] : undefined;
  const selX = selected !== null ? xOf(selected) : 0;
  const selRatio = selX / W;
  const flip = selRatio > 0.6;
  const mmFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const conditionOf = (p: HourlyPoint) =>
    t(`conditions.${wmoToKey(p.weatherCode)}` as Parameters<typeof t>[0]);
  const describe = (p: HourlyPoint) =>
    t('chart.describe', {
      time: p.time.slice(11, 16),
      condition: conditionOf(p),
      temp: p.temperature,
      prob: p.precipitationProbability,
    }) +
    (p.precipitation > 0 ? ` ${t('chart.describeMm', { mm: mmFormat.format(p.precipitation) })}` : '');

  return (
    <div className="w-full">
      {/*
        En pantallas estrechas el gráfico conservaba el ancho del contenedor y
        se encogía entero: las etiquetas quedaban en 6 px, ilegibles. Ahora se
        le pone un ancho mínimo igual al del viewBox, de modo que en móvil sale
        a tamaño natural y se desplaza en horizontal, y en escritorio sigue
        ocupando todo el ancho porque ya supera ese mínimo.
      */}
      <div ref={scrollerRef} className="styled-scrollbar -mx-1 overflow-x-auto px-1 pb-1">
        <div
          ref={plotRef}
          className="relative min-w-[720px] cursor-crosshair select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          style={{ WebkitTouchCallout: 'none' }}
          tabIndex={0}
          role="group"
          aria-label={`${title ?? t('dayChart')}. ${t('chart.keyboardHint')}`}
          aria-describedby={liveId}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={endGesture}
          onPointerLeave={onPointerLeave}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => e.preventDefault()}
        >
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden="true">
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: 'hsl(var(--state-heat))', stopOpacity: 0.35 }} />
                <stop offset="100%" style={{ stopColor: 'hsl(var(--state-heat))', stopOpacity: 0 }} />
              </linearGradient>
              <linearGradient id={rainGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: 'hsl(var(--state-cool))', stopOpacity: 0.65 }} />
                <stop offset="100%" style={{ stopColor: 'hsl(var(--state-cool))', stopOpacity: 0.15 }} />
              </linearGradient>
            </defs>

            {/* Rain probability bars (behind the temperature curve) */}
            {points.map((p, i) => {
              if (p.precipitationProbability <= 0) return null;
              const barH = (p.precipitationProbability / 100) * RAIN_MAX_H;
              const bw = Math.max(stepX * 0.5, 4);
              return (
                <rect
                  key={`rain-${p.time}`}
                  x={xOf(i) - bw / 2}
                  y={AXIS_Y - barH}
                  width={bw}
                  height={barH}
                  rx={2}
                  fill={`url(#${rainGradId})`}
                  opacity={selected === null || selected === i ? 1 : 0.55}
                />
              );
            })}

            {/* Baseline */}
            <line
              x1={PAD_L}
              y1={AXIS_Y}
              x2={W - PAD_R}
              y2={AXIS_Y}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeWidth="1"
            />

            {/* Temperature area + curve */}
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
              d={linePath}
              fill="none"
              className="stroke-state-heat"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Current-hour marker */}
            {nowIdx >= 0 && (
              <g opacity={selected === null || selected === nowIdx ? 1 : 0.45}>
                <line
                  x1={xOf(nowIdx)}
                  y1={PAD_TOP - 10}
                  x2={xOf(nowIdx)}
                  y2={AXIS_Y}
                  stroke="currentColor"
                  strokeOpacity="0.25"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={xOf(nowIdx)}
                  cy={curve[nowIdx]!.y}
                  r="5"
                  className="fill-state-heat"
                  style={{ stroke: 'hsl(var(--card))' }}
                  strokeWidth="2.5"
                />
              </g>
            )}

            {/* Max temperature label */}
            <text
              x={xOf(maxIdx)}
              y={curve[maxIdx]!.y - 13}
              textAnchor="middle"
              className="fill-foreground"
              fontSize="15"
              fontWeight="600"
            >
              {Math.max(...temps)}°
            </text>

            {/* Min temperature label (skip if it collides with max).
                Si la mínima cae pegada al eje, la etiqueta se pone encima del
                punto en vez de debajo: si no, se monta sobre las horas. */}
            {minIdx !== maxIdx &&
              (() => {
                const below = curve[minIdx]!.y + 22;
                const y = below > AXIS_Y - 4 ? curve[minIdx]!.y - 12 : below;
                return (
                  <text
                    x={xOf(minIdx)}
                    y={y}
                    textAnchor="middle"
                    className="fill-muted-foreground"
                    fontSize="14"
                  >
                    {Math.min(...temps)}°
                  </text>
                );
              })()}

            {/* Hour axis labels — cada 2 horas, que a tamaño natural caben */}
            {points.map((p, i) => {
              const isSel = i === selected;
              if (i % 2 !== 0 && i !== nowIdx && !isSel) return null;
              const isNow = i === nowIdx;
              return (
                <text
                  key={`h-${p.time}`}
                  x={xOf(i)}
                  y={H - 13}
                  textAnchor="middle"
                  className={isNow || isSel ? 'fill-foreground' : 'fill-muted-foreground'}
                  fontSize="12"
                  fontWeight={isNow || isSel ? 600 : 400}
                >
                  {isNow && !isSel ? t('now') : p.time.slice(11, 13)}
                </text>
              );
            })}

            {/* Selection: guía vertical y anillo sobre la curva */}
            {sel && selected !== null && (
              <g pointerEvents="none">
                <line
                  x1={selX}
                  y1={PAD_TOP - 18}
                  x2={selX}
                  y2={AXIS_Y}
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth="1"
                />
                <circle
                  cx={selX}
                  cy={curve[selected]!.y}
                  r="6"
                  style={{ fill: 'hsl(var(--card))' }}
                  className="stroke-state-heat"
                  strokeWidth="3"
                />
              </g>
            )}
          </svg>

          {/* Tooltip: HTML encima del SVG para usar la tipografía de la app. */}
          {sel && (
            <div
              className="pointer-events-none absolute top-1 z-10 w-max min-w-[8.5rem] rounded-xl border border-border/70 bg-card/95 px-3 py-2 text-card-foreground shadow-lg backdrop-blur-sm"
              style={{
                left: `${selRatio * 100}%`,
                transform: flip ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
              }}
            >
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span className="tnum font-medium">{sel.time.slice(11, 16)}</span>
                <span className="text-base leading-none" aria-hidden="true">
                  {wmoToEmoji(sel.weatherCode, sel.isDay)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="h-0.5 w-3 shrink-0 rounded-full bg-state-heat" aria-hidden="true" />
                <span className="tnum text-base font-semibold">{sel.temperature}°</span>
                <span className="text-xs text-muted-foreground">{conditionOf(sel)}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-0.5 w-3 shrink-0 rounded-full bg-state-cool" aria-hidden="true" />
                <span className="tnum text-sm font-semibold">{sel.precipitationProbability} %</span>
                <span className="text-xs text-muted-foreground">
                  {sel.precipitation > 0
                    ? t('chart.rainWithMm', { mm: mmFormat.format(sel.precipitation) })
                    : t('chart.rain')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-1 flex items-center justify-between gap-3 text-[10px]">
        <span className="text-muted-foreground">{t('chart.hint')}</span>
        {hasRain && (
          <span className="flex items-center gap-1 text-state-cool">
            <Umbrella className="size-2.5" />
            <span>{t('chanceOfRain')}</span>
          </span>
        )}
      </div>

      <p id={liveId} className="sr-only" aria-live="polite">
        {sel ? describe(sel) : ''}
      </p>
    </div>
  );
}
