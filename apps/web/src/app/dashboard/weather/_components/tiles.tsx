import type { ComponentType, ReactNode } from 'react';
import { ArrowDown, ArrowUp, Droplets, Eye, Gauge, Equal, Sun, Thermometer, Umbrella, Wind } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

import { cn } from '@/lib/utils';
import {
  compassPoint,
  feelsLikeReason,
  uvCategory,
  uvProtectionWindow,
  visibilityCategory,
} from '@/lib/weather-derive';
import type { WeatherDetail } from '@/lib/weather-types';

// ─── Armazón común ──────────────────────────────────────────────────────────

/**
 * Una tarjeta de detalle: título pequeño en versalitas con su icono, una cifra
 * protagonista y, al pie, una frase que la explica. Como los módulos de la app
 * Tiempo de iOS, todas miden lo mismo para que la rejilla respire.
 */
export function Tile({
  icon: Icon,
  title,
  children,
  footer,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('glass flex min-h-[11.5rem] flex-col rounded-2xl p-4', className)}>
      <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {title}
      </h3>
      <div className="flex-1">{children}</div>
      {footer && <p className="mt-3 text-xs leading-snug text-muted-foreground">{footer}</p>}
    </section>
  );
}

/** Cifra protagonista de una tarjeta. */
function Big({ children, unit }: { children: ReactNode; unit?: string }) {
  return (
    <p className="tnum text-[2rem] font-semibold leading-none tracking-tight">
      {children}
      {unit && <span className="ml-1 text-base font-medium text-muted-foreground">{unit}</span>}
    </p>
  );
}

/**
 * Barra de escala con un punto en la posición del valor. Los colores salen de
 * los tokens; la escala la decide quien llama.
 */
function ScaleBar({ position, gradient, label }: { position: number; gradient: string; label: string }) {
  const pct = Math.min(100, Math.max(0, position * 100));
  return (
    <div className="relative mt-3 h-1.5 rounded-full" style={{ background: gradient }} role="img" aria-label={label}>
      <span
        className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card"
        style={{ left: `${pct}%` }}
      />
    </div>
  );
}

/** Verde → oro → rojo → violeta: de inocuo a extremo, sin el ámbar de la calefacción. */
export const SEVERITY_GRADIENT =
  'linear-gradient(to right, hsl(var(--state-live)), hsl(var(--state-light)) 40%, hsl(var(--destructive)) 75%, hsl(var(--primary)))';

const todayHours = (weather: WeatherDetail) => weather.dayHours[weather.currentTime.slice(0, 10)] ?? [];

// ─── UV ─────────────────────────────────────────────────────────────────────

export async function UvTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const uv = Math.round(weather.current.uvIndex);
  const category = t(`uv.${uvCategory(uv)}` as Parameters<typeof t>[0]);
  const protection = uvProtectionWindow(todayHours(weather));
  return (
    <Tile
      icon={Sun}
      title={t('uv.title')}
      footer={protection ? t('uv.protect', protection) : t('uv.noProtect')}
    >
      <Big>{uv}</Big>
      <p className="mt-1 text-sm font-medium">{category}</p>
      <ScaleBar position={Math.min(uv, 11) / 11} gradient={SEVERITY_GRADIENT} label={`${uv} · ${category}`} />
    </Tile>
  );
}

// ─── Viento ─────────────────────────────────────────────────────────────────

/**
 * Brújula con la flecha en el sentido en que sopla: la cola en el rumbo de
 * origen y la punta hacia donde va. Un viento del norte (0°) baja de arriba
 * abajo.
 */
function Compass({ degrees, speed, unit, letters }: { degrees: number; speed: number; unit: string; letters: Record<'N' | 'E' | 'S' | 'W', string> }) {
  const c = 50;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  return (
    <svg viewBox="0 0 100 100" className="mx-auto block size-28" aria-hidden="true">
      {ticks.map((a) => {
        const major = a % 90 === 0;
        const r1 = major ? 37 : 40;
        const rad = ((a - 90) * Math.PI) / 180;
        return (
          <line
            key={a}
            x1={c + Math.cos(rad) * r1}
            y1={c + Math.sin(rad) * r1}
            x2={c + Math.cos(rad) * 44}
            y2={c + Math.sin(rad) * 44}
            stroke="currentColor"
            strokeOpacity={major ? 0.55 : 0.2}
            strokeWidth={major ? 1.5 : 1}
          />
        );
      })}
      {(
        [
          ['N', 50, 7],
          ['E', 95, 51.5],
          ['S', 50, 96],
          ['W', 5, 51.5],
        ] as const
      ).map(([k, x, y]) => (
        <text
          key={k}
          x={x}
          y={y}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize="8"
          fontWeight="600"
          className="fill-muted-foreground"
        >
          {letters[k]}
        </text>
      ))}
      <g transform={`rotate(${degrees} ${c} ${c})`}>
        <line x1={c} y1={14} x2={c} y2={80} className="stroke-foreground" strokeWidth="2" strokeLinecap="round" />
        <circle cx={c} cy={14} r="3" className="fill-card stroke-foreground" strokeWidth="1.5" />
        <path d={`M ${c - 5} 79 L ${c} 88 L ${c + 5} 79 Z`} className="fill-foreground" />
      </g>
      <circle cx={c} cy={c} r="17" className="fill-card" />
      <text x={c} y={c - 2} textAnchor="middle" fontSize="13" fontWeight="600" className="fill-foreground tnum">
        {speed}
      </text>
      <text x={c} y={c + 9} textAnchor="middle" fontSize="6.5" className="fill-muted-foreground">
        {unit}
      </text>
    </svg>
  );
}

export async function WindTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const { windSpeed, windGusts, windDirection } = weather.current;
  const point = compassPoint(windDirection);
  return (
    <Tile
      icon={Wind}
      title={t('wind.title')}
      footer={
        <>
          {t('wind.gusts', { value: windGusts })}
          <br />
          {windSpeed > 0 ? t(`wind.from.${point}` as Parameters<typeof t>[0]) : t('wind.calm')}
        </>
      }
    >
      <Compass
        degrees={windDirection}
        speed={windSpeed}
        unit="km/h"
        letters={{ N: t('compass.N'), E: t('compass.E'), S: t('compass.S'), W: t('compass.W') }}
      />
    </Tile>
  );
}

// ─── Precipitación ──────────────────────────────────────────────────────────

export async function PrecipitationTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const nf = new Intl.NumberFormat(await getLocale(), { maximumFractionDigits: 1 });
  return (
    <Tile
      icon={Umbrella}
      title={t('precip.title')}
      footer={
        weather.rainNext24h > 0
          ? t('precip.next', { mm: nf.format(weather.rainNext24h) })
          : t('precip.noneNext')
      }
    >
      <Big unit="mm">{nf.format(weather.rainLast24h)}</Big>
      <p className="mt-1 text-sm text-muted-foreground">{t('precip.last24h')}</p>
    </Tile>
  );
}

// ─── Sensación térmica ──────────────────────────────────────────────────────

export async function FeelsLikeTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const { temperature, feelsLike, humidity, windSpeed } = weather.current;
  const reason = feelsLikeReason(temperature, feelsLike, humidity, windSpeed);
  return (
    <Tile icon={Thermometer} title={t('feels.title')} footer={t(`feels.${reason}` as Parameters<typeof t>[0])}>
      <Big>{feelsLike}°</Big>
      <p className="tnum mt-1 text-sm text-muted-foreground">{t('feels.actual', { value: temperature })}</p>
    </Tile>
  );
}

// ─── Humedad ────────────────────────────────────────────────────────────────

export async function HumidityTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  return (
    <Tile icon={Droplets} title={t('humidity.title')} footer={t('humidity.dewPoint', { value: weather.current.dewPoint })}>
      <Big unit="%">{weather.current.humidity}</Big>
    </Tile>
  );
}

// ─── Visibilidad ────────────────────────────────────────────────────────────

export async function VisibilityTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const meters = weather.current.visibility;
  const km = meters / 1000;
  const nf = new Intl.NumberFormat(await getLocale(), { maximumFractionDigits: km < 10 ? 1 : 0 });
  const category = visibilityCategory(meters);
  return (
    <Tile icon={Eye} title={t('visibility.title')} footer={t(`visibility.${category}Desc` as Parameters<typeof t>[0])}>
      <Big unit="km">{nf.format(km)}</Big>
      <p className="mt-1 text-sm font-medium">{t(`visibility.${category}` as Parameters<typeof t>[0])}</p>
    </Tile>
  );
}

// ─── Presión ────────────────────────────────────────────────────────────────

const P_MIN = 960;
const P_MAX = 1050;

/** Medio dial de 960 a 1050 hPa con la aguja en el valor actual. */
function PressureGauge({ value }: { value: number }) {
  const ratio = Math.min(1, Math.max(0, (value - P_MIN) / (P_MAX - P_MIN)));
  const angle = Math.PI * (1 - ratio); // 180° (izquierda) → 0° (derecha)
  const cx = 50;
  const cy = 50;
  const r = 40;
  const ticks = Array.from({ length: 19 }, (_, i) => i / 18);
  return (
    <svg viewBox="0 0 100 58" className="mx-auto block w-32" aria-hidden="true">
      {ticks.map((f) => {
        const a = Math.PI * (1 - f);
        return (
          <line
            key={f}
            x1={cx + Math.cos(a) * (r - 6)}
            y1={cy - Math.sin(a) * (r - 6)}
            x2={cx + Math.cos(a) * r}
            y2={cy - Math.sin(a) * r}
            stroke="currentColor"
            strokeOpacity={Math.abs(f - ratio) < 1 / 36 ? 0 : 0.25}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        );
      })}
      <line
        x1={cx + Math.cos(angle) * (r - 10)}
        y1={cy - Math.sin(angle) * (r - 10)}
        x2={cx + Math.cos(angle) * (r + 2)}
        y2={cy - Math.sin(angle) * (r + 2)}
        className="stroke-foreground"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export async function PressureTile({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather.section');
  const trend = weather.pressureTrend;
  const TrendIcon = trend === 'rising' ? ArrowUp : trend === 'falling' ? ArrowDown : Equal;
  return (
    <Tile icon={Gauge} title={t('pressure.title')} footer={t(`pressure.${trend}Desc` as Parameters<typeof t>[0])}>
      <PressureGauge value={weather.current.pressure} />
      <div className="-mt-3 flex flex-col items-center">
        <TrendIcon className="size-4 text-muted-foreground" aria-hidden="true" />
        <p className="tnum text-xl font-semibold leading-tight">{weather.current.pressure}</p>
        <p className="text-xs text-muted-foreground">hPa · {t(`pressure.${trend}` as Parameters<typeof t>[0])}</p>
      </div>
    </Tile>
  );
}
