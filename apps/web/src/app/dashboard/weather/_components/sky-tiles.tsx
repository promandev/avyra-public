import { Moon, Sunset } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { moonLitPath, type ArcSample, type MoonInfo, type SunArc } from '@/lib/astro';
import { splitDuration } from '@/lib/weather-derive';
import type { WeatherDetail } from '@/lib/weather-types';
import { Tile } from './tiles';

// ─── Trayectoria en el cielo ────────────────────────────────────────────────

const ARC_H = 64;
const HORIZON = 40;
/** Grados por píxel: 70° de altura llenan el hueco sobre el horizonte. */
const DEG_PER_PX = 70 / (HORIZON - 4);

/**
 * La altura del sol o de la luna a lo largo del día local, con la línea del
 * horizonte y el astro en su sitio de ahora. La parte de la curva que queda
 * por encima del horizonte se pinta más fuerte: es cuando se ve.
 */
function SkyArc({
  samples,
  now,
  tone,
  label,
  width = 200,
}: {
  samples: ArcSample[];
  now: ArcSample;
  tone: 'sun' | 'moon';
  label: string;
  /** Ancho del lienzo; la tarjeta de la luna es doble y lo pide más ancho para no crecer en alto. */
  width?: number;
}) {
  const ARC_W = width;
  // Un solo arco de sol y uno de luna por página: el id fijo no choca.
  const clipId = `sky-arc-${tone}`;
  const x = (minute: number) => (minute / 1440) * ARC_W;
  const y = (alt: number) => Math.min(ARC_H - 2, Math.max(2, HORIZON - alt / DEG_PER_PX));
  const d = samples.map((s, i) => `${i ? 'L' : 'M'} ${x(s.minute).toFixed(1)} ${y(s.altitude).toFixed(1)}`).join(' ');
  const up = now.altitude > 0;
  const lit = tone === 'sun' ? 'stroke-state-light' : 'stroke-foreground/70';
  const dot = tone === 'sun' ? 'fill-state-light' : 'fill-foreground';

  return (
    <svg viewBox={`0 0 ${ARC_W} ${ARC_H}`} className="block h-auto w-full" role="img" aria-label={label}>
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={ARC_W} height={HORIZON} />
        </clipPath>
      </defs>
      <path d={d} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.5" />
      <path d={d} fill="none" className={lit} strokeWidth="2.5" strokeLinecap="round" clipPath={`url(#${clipId})`} />
      <line x1="0" y1={HORIZON} x2={ARC_W} y2={HORIZON} stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
      <circle
        cx={x(Math.min(1440, Math.max(0, now.minute)))}
        cy={y(now.altitude)}
        r="5"
        className={up ? dot : 'fill-muted-foreground'}
        style={{ stroke: 'hsl(var(--card))' }}
        strokeWidth="2"
      />
    </svg>
  );
}

// ─── Sol ────────────────────────────────────────────────────────────────────

const hhmm = (stamp?: string) => stamp?.slice(11, 16) ?? '—';

export async function SunTile({ weather, sun }: { weather: WeatherDetail; sun: SunArc }) {
  const t = await getTranslations('weather.section');
  const now = weather.currentTime;
  const today = weather.daily[0];
  const tomorrow = weather.daily[1];

  // El acontecimiento que viene: amanecer de hoy, ocaso de hoy o amanecer de mañana.
  const next =
    today?.sunrise && now < today.sunrise
      ? { kind: 'sunrise' as const, time: today.sunrise }
      : today?.sunset && now < today.sunset
        ? { kind: 'sunset' as const, time: today.sunset }
        : { kind: 'sunrise' as const, time: tomorrow?.sunrise };
  const other = next.kind === 'sunset' ? { kind: 'sunrise' as const, time: today?.sunrise } : { kind: 'sunset' as const, time: today?.sunset };
  const daylight = today?.daylightDuration ? splitDuration(today.daylightDuration) : null;

  return (
    <Tile
      icon={Sunset}
      title={t(next.kind === 'sunrise' ? 'sun.titleSunrise' : 'sun.titleSunset')}
      footer={
        <>
          {t(other.kind === 'sunrise' ? 'sun.sunriseAt' : 'sun.sunsetAt', { time: hhmm(other.time) })}
          {daylight && (
            <>
              <br />
              {t('sun.daylight', daylight)}
            </>
          )}
        </>
      }
    >
      <p className="tnum text-[2rem] font-semibold leading-none tracking-tight">{hhmm(next.time)}</p>
      <div className="mt-3">
        <SkyArc samples={sun.arc} now={sun.now} tone="sun" label={t('sun.arcLabel')} />
      </div>
    </Tile>
  );
}

// ─── Luna ───────────────────────────────────────────────────────────────────

function MoonDrawing({ moon, label }: { moon: MoonInfo; label: string }) {
  const r = 40;
  return (
    <svg viewBox={`0 0 ${2 * r} ${2 * r}`} className="size-16 shrink-0" role="img" aria-label={label}>
      {/* La parte iluminada es siempre la clara: en tema claro, el fondo; en oscuro, casi blanco. */}
      <circle cx={r} cy={r} r={r} className="fill-foreground/15 dark:fill-foreground/10" />
      <path d={moonLitPath(moon.phase, r, moon.south)} className="fill-background dark:fill-foreground/85" />
      <circle cx={r} cy={r} r={r - 0.5} fill="none" stroke="currentColor" strokeOpacity="0.2" />
    </svg>
  );
}

export async function MoonTile({ moon, locale }: { moon: MoonInfo; locale: string }) {
  const t = await getTranslations('weather.section');
  const phaseName = t(`moon.phase.${moon.phaseKey}` as Parameters<typeof t>[0]);
  const fullDate = new Date(`${moon.nextFull.date}T12:00:00`).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
  });
  // Fila compacta de tres datos para que la tarjeta, que es doble de ancha,
  // no crezca en alto y estire las de su fila.
  const facts: { label: string; value: string; detail?: string }[] = [
    { label: t('moon.rise'), value: moon.rise ?? t('moon.noRise') },
    { label: t('moon.set'), value: moon.set ?? t('moon.noSet') },
    moon.nextFull.days === 0
      ? { label: t('moon.nextFull'), value: t('moon.fullToday') }
      : { label: t('moon.nextFull'), value: fullDate, detail: t('moon.fullIn', { days: moon.nextFull.days }) },
  ];

  return (
    <Tile icon={Moon} title={t('moon.title')} className="col-span-2">
      <div className="flex items-center gap-4">
        <MoonDrawing moon={moon} label={`${phaseName}, ${moon.illumination} %`} />
        <div className="min-w-0">
          <p className="text-lg font-semibold leading-tight">{phaseName}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t('moon.illumination')} <span className="tnum font-medium text-foreground">{moon.illumination} %</span>
          </p>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-3">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{f.label}</dt>
            <dd className="tnum text-sm font-medium">
              {f.value}
              {f.detail && <span className="block text-xs font-normal text-muted-foreground">{f.detail}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2">
        <SkyArc samples={moon.arc} now={moon.now} tone="moon" label={t('moon.arcLabel')} width={640} />
      </div>
    </Tile>
  );
}
