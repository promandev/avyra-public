import { Flower2, Leaf } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { getAirQuality } from '@/lib/weather';
import { aqiCategory } from '@/lib/weather-derive';
import { SEVERITY_GRADIENT, Tile } from './tiles';

/**
 * Calidad del aire (índice europeo) y polen. Es una lectura aparte y opcional:
 * va en su propio `<Suspense>` y, si falla, estas dos tarjetas desaparecen sin
 * llevarse nada más por delante. El polen sólo existe donde el proveedor lo
 * cubre (Europa).
 */
export async function AirQualityTiles({ latitude, longitude }: { latitude: number; longitude: number }) {
  const air = await getAirQuality(latitude, longitude);
  if (!air) return null;
  const t = await getTranslations('weather.section');
  const category = aqiCategory(air.aqi);
  const categoryLabel = t(`air.${category}` as Parameters<typeof t>[0]);
  const pollen = air.pollen;

  return (
    <>
      <Tile
        icon={Leaf}
        title={t('air.title')}
        footer={
          air.dominant
            ? t('air.dominant', { pollutant: t(`air.pollutant.${air.dominant}` as Parameters<typeof t>[0]) })
            : undefined
        }
      >
        <p className="tnum text-[2rem] font-semibold leading-none tracking-tight">{air.aqi}</p>
        <p className="mt-1 text-sm font-medium">{categoryLabel}</p>
        <div
          className="relative mt-3 h-1.5 rounded-full"
          style={{ background: SEVERITY_GRADIENT }}
          role="img"
          aria-label={`${air.aqi} · ${categoryLabel}`}
        >
          <span
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card"
            style={{ left: `${Math.min(100, air.aqi)}%` }}
          />
        </div>
      </Tile>

      {pollen && (
        <Tile
          icon={Flower2}
          title={t('pollen.title')}
          footer={
            pollen.type
              ? t('pollen.main', {
                  type: t(`pollen.type.${pollen.type}` as Parameters<typeof t>[0]),
                  value: pollen.value,
                })
              : t('pollen.noneDesc')
          }
        >
          <p className="text-[1.6rem] font-semibold leading-tight tracking-tight">
            {t(`pollen.level.${pollen.level}` as Parameters<typeof t>[0])}
          </p>
        </Tile>
      )}
    </>
  );
}
