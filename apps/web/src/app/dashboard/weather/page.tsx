import Link from 'next/link';
import { Suspense } from 'react';
import { eq } from 'drizzle-orm';
import { MapPin, TriangleAlert } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

import { moonInfo, sunArc } from '@/lib/astro';
import { auth } from '@/lib/auth';
import { getActiveHouseholdId } from '@/lib/household';
import { getWeatherDetail } from '@/lib/weather';
import type { HourlyPoint, WeatherDetail } from '@/lib/weather-types';
import { getDb, households } from '@pradomotica/db';
import { PageHeader } from '../_components/page-header';
import { AirQualityTiles } from './_components/air-quality-tiles';
import { ForecastExplorer, type ExplorerDay } from './_components/forecast-explorer';
import { HourlyStrip } from './_components/hourly-strip';
import { RadarSection } from './_components/radar-section';
import { MoonTile, SunTile } from './_components/sky-tiles';
import {
  FeelsLikeTile,
  HumidityTile,
  PrecipitationTile,
  PressureTile,
  UvTile,
  VisibilityTile,
  WindTile,
} from './_components/tiles';
import { WeatherHero } from './_components/weather-hero';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('weather.section');
  return { title: t('title') };
}

/**
 * Sección del tiempo, a la manera de la app Tiempo de iOS: siempre para la
 * dirección del hogar activo, y para cualquier miembro (no es una sección que
 * el propietario pueda bloquear: es el parte público de una dirección que ya
 * se ve en la portada).
 */
export default async function WeatherPage() {
  const t = await getTranslations('weather');
  const session = await auth();
  const activeId = session?.user?.id ? await getActiveHouseholdId(session.user.id) : null;

  let address: string | null = null;
  if (activeId) {
    const [hh] = await getDb()
      .select({ address: households.address })
      .from(households)
      .where(eq(households.id, activeId))
      .limit(1);
    address = hh?.address ?? null;
  }

  return (
    <div className="container py-10">
      <PageHeader title={t('section.title')} subtitle={t('section.subtitle')} />
      {address ? (
        <Suspense fallback={<WeatherSkeleton />}>
          <WeatherBody address={address} />
        </Suspense>
      ) : (
        <Notice
          emoji="🌍"
          title={t('noLocation')}
          text={t('noLocationDesc')}
          action={{ href: '/dashboard/settings', label: t('goToSettings') }}
        />
      )}
    </div>
  );
}

async function WeatherBody({ address }: { address: string }) {
  const weather = await getWeatherDetail(address);
  const t = await getTranslations('weather');
  if (!weather) return <Notice emoji="🌧️" text={t('noData')} />;

  const locale = await getLocale();
  const now = new Date();
  const moon = moonInfo(now, weather.latitude, weather.longitude, weather.utcOffsetSeconds);
  const sun = sunArc(now, weather.latitude, weather.longitude, weather.utcOffsetSeconds);
  const today = weather.daily[0];

  return (
    <div className="space-y-6 animate-fade-in">
      <WeatherHero weather={weather} />

      {weather.alerts.length > 0 && <Alerts weather={weather} locale={locale} />}

      <HourlyStrip weather={weather} />

      <ForecastExplorer
        days={explorerDays(weather, locale, t('today'), t('tomorrow'))}
        dayHours={slimDayHours(weather)}
        currentTime={weather.currentTime}
        currentTemperature={weather.current.temperature}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Suspense fallback={<div className="glass col-span-2 min-h-[18rem] rounded-2xl lg:row-span-2" />}>
          <RadarSection
            latitude={weather.latitude}
            longitude={weather.longitude}
            utcOffsetSeconds={weather.utcOffsetSeconds}
          />
        </Suspense>
        <UvTile weather={weather} />
        <SunTile weather={weather} sun={sun} />
        <WindTile weather={weather} />
        <PrecipitationTile weather={weather} />
        <MoonTile moon={moon} locale={locale} />
        <FeelsLikeTile weather={weather} />
        <HumidityTile weather={weather} />
        <VisibilityTile weather={weather} />
        <PressureTile weather={weather} />
        <Suspense fallback={null}>
          <AirQualityTiles latitude={weather.latitude} longitude={weather.longitude} />
        </Suspense>
      </div>

      {today && (
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <MapPin className="size-3" />
          {t('section.source', { location: weather.locationName })}
        </p>
      )}
    </div>
  );
}

// ─── Datos para el explorador (cliente) ─────────────────────────────────────

function dayLabel(date: string, locale: string, todayLabel: string, tomorrowLabel: string, index: number) {
  if (index === 0) return todayLabel;
  if (index === 1) return tomorrowLabel;
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
}

function explorerDays(weather: WeatherDetail, locale: string, todayLabel: string, tomorrowLabel: string): ExplorerDay[] {
  return weather.daily.map((d, i) => ({
    date: d.date,
    label: dayLabel(d.date, locale, todayLabel, tomorrowLabel, i),
    weekday: new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    weatherCode: d.weatherCode,
    tempMin: d.tempMin,
    tempMax: d.tempMax,
    precipitationProbability: d.precipitationProbability,
  }));
}

/** Al cliente sólo le hacen falta las variables del gráfico. */
function slimDayHours(weather: WeatherDetail): Record<string, HourlyPoint[]> {
  const out: Record<string, HourlyPoint[]> = {};
  for (const [date, hours] of Object.entries(weather.dayHours)) {
    out[date] = hours.map((h) => ({
      time: h.time,
      temperature: h.temperature,
      weatherCode: h.weatherCode,
      precipitationProbability: h.precipitationProbability,
      precipitation: h.precipitation,
      isDay: h.isDay,
    }));
  }
  return out;
}

// ─── Piezas sueltas ─────────────────────────────────────────────────────────

async function Alerts({ weather, locale }: { weather: WeatherDetail; locale: string }) {
  const t = await getTranslations('weather');
  return (
    <div className="space-y-2">
      {weather.alerts.map((alert) => (
        <div
          key={`${alert.type}-${alert.date}`}
          className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div>
            <p className="text-sm font-medium">{t('alerts.title')}</p>
            <p className="text-sm text-muted-foreground">
              {t(`alerts.${alert.type}` as Parameters<typeof t>[0], {
                date: new Date(`${alert.date}T12:00:00`).toLocaleDateString(locale, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                }),
              })}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Notice({
  emoji,
  title,
  text,
  action,
}: {
  emoji: string;
  title?: string;
  text: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="glass flex flex-col items-center justify-center gap-4 rounded-2xl p-10 text-center animate-fade-in">
      <span className="text-5xl">{emoji}</span>
      <div className="space-y-1">
        {title && <h2 className="text-lg font-semibold">{title}</h2>}
        <p className="max-w-xs text-sm text-muted-foreground">{text}</p>
      </div>
      {action && (
        <Link
          href={action.href}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}

function WeatherSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <div className="surface-hero h-56 animate-pulse" />
      <div className="glass h-40 animate-pulse rounded-2xl" />
      <div className="glass h-72 animate-pulse rounded-2xl" />
    </div>
  );
}
