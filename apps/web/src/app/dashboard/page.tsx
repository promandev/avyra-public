import { cache, Suspense } from 'react';
import { eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';

import { auth } from '@/lib/auth';
import { getActiveHouseholdId } from '@/lib/household';
import { getAwayView } from '@/lib/away-mode';
import { getHouseOverview } from '@/lib/home-pulse';
import { filterOverview } from '@/lib/home-overview-filter';
import { HOUSEHOLD_SECTIONS } from '@/lib/household-sections';
import { getSectionAccess } from '@/lib/section-access';
import { getWeatherForLocation } from '@/lib/weather';
import { getDb, households } from '@pradomotica/db';
import { AwayNotice } from './_components/home/away-notice';
import { HomeView } from './_components/home/home-view';
import { Section } from './_components/home/section';
import { WeatherWidget } from './_components/weather-widget';

/**
 * El tiempo se consulta una sola vez por petición gracias a `cache`.
 */
const loadWeather = cache(async (address: string | null) =>
  address ? getWeatherForLocation(address) : null,
);

async function WeatherDetailSection({ address }: { address: string | null }) {
  const weather = await loadWeather(address);
  const t = await getTranslations('dashboard');
  return (
    <Section title={t('weatherSection')}>
      <WeatherWidget weather={weather} hasAddress={!!address} />
    </Section>
  );
}

/**
 * Portada del panel. La composición vive en `HomeView`; aquí sólo se resuelve
 * quién mira, qué hogar tiene activo y dónde está para el tiempo.
 */
export default async function DashboardPage() {
  const session = await auth();

  const activeId = session?.user?.id ? await getActiveHouseholdId(session.user.id) : null;

  let address: string | null = null;
  if (activeId) {
    const db = getDb();
    const [hh] = await db
      .select({ address: households.address })
      .from(households)
      .where(eq(households.id, activeId))
      .limit(1);
    address = hh?.address ?? null;
  }

  // Misma lectura que el layout (fondo y menú): `cache` evita repetirla. Sin
  // los grupos de las secciones que el propietario haya bloqueado a quien mira.
  const [fullOverview, sectionAccess, away] = await Promise.all([
    getHouseOverview(activeId),
    getSectionAccess(),
    // Sin su tabla (migración pendiente) la portada se pinta igual, sin el aviso.
    activeId
      ? getAwayView(activeId).catch((err) => {
          console.error('[away] View failed:', err instanceof Error ? err.message : err);
          return null;
        })
      : null,
  ]);
  const overview = filterOverview(fullOverview, sectionAccess?.allowed ?? new Set(HOUSEHOLD_SECTIONS));

  const canManage = sectionAccess?.role === 'owner' || sectionAccess?.role === 'admin';
  // Los nombres de aparatos sólo viajan a quien puede manejarlo: un viewer puede tener secciones bloqueadas.
  const awayView = away && (canManage ? away : { ...away, lights: [], pending: [], camerasOffline: [] });

  return (
    <HomeView
      name={session?.user.name ?? session?.user.email ?? ''}
      overview={overview}
      away={awayView && awayView.status !== 'off' && <AwayNotice view={awayView} canManage={canManage} />}
    >
      <Suspense fallback={null}>
        <WeatherDetailSection address={address} />
      </Suspense>
    </HomeView>
  );
}
