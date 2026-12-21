import { MapPin } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { skyPhase } from '@/lib/kiosk/sky';
import { wmoToEmoji, wmoToFamily, wmoToKey } from '@/lib/weather-codes';
import { heroTone, type HeroTone } from '@/lib/weather-derive';
import type { WeatherDetail } from '@/lib/weather-types';

/**
 * Tinte de la cabecera según la fase del día y el tiempo que hace, como el
 * cielo de fondo de la app Tiempo pero con los tokens del sistema: oro de día
 * despejado, violeta de marca de noche, cian con lluvia, gris con nubes.
 * Clases literales: Tailwind tiene que verlas enteras.
 */
const TONE: Record<HeroTone, string> = {
  day: 'from-state-light/25 via-state-light/[0.06] to-transparent',
  twilight: 'from-state-light/20 via-primary/10 to-primary/[0.04]',
  night: 'from-primary/30 via-primary/10 to-transparent',
  rain: 'from-state-cool/25 via-state-cool/[0.07] to-transparent',
  snow: 'from-state-cool/15 via-foreground/[0.05] to-transparent',
  cloudy: 'from-muted-foreground/20 via-muted-foreground/[0.06] to-transparent',
};

export async function WeatherHero({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather');
  const { current, currentTime } = weather;
  const today = weather.daily[0];
  const phase = skyPhase(
    currentTime.slice(11, 16),
    today?.sunrise?.slice(11, 16) ?? null,
    today?.sunset?.slice(11, 16) ?? null,
  );
  const tone = TONE[heroTone(phase, wmoToFamily(current.weatherCode))];
  const condition = t(`conditions.${wmoToKey(current.weatherCode)}` as Parameters<typeof t>[0]);

  return (
    <section className="surface-hero relative overflow-hidden px-6 py-7 sm:px-10 sm:py-9">
      <div aria-hidden="true" className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${tone}`} />
      {/* En móvil el icono se queda a la derecha de la temperatura, más pequeño, en vez de bajar a otra línea. */}
      <div className="relative flex items-start justify-between gap-4 sm:items-center sm:gap-6">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">{weather.locationName}</span>
          </p>
          <p className="tnum mt-3 text-[5rem] font-semibold leading-none tracking-[-0.05em] sm:text-[6.5rem]">
            {current.temperature}°
          </p>
          <p className="mt-3 text-lg font-medium">{condition}</p>
          <p className="tnum mt-0.5 text-sm text-muted-foreground">
            {today && t('section.highLow', { max: today.tempMax, min: today.tempMin })}
            {' · '}
            {t('section.feelsLikeShort', { value: current.feelsLike })}
          </p>
        </div>
        <span
          className="shrink-0 select-none pt-8 text-[4rem] leading-none sm:pt-0 sm:text-[7rem]"
          role="img"
          aria-label={condition}
        >
          {wmoToEmoji(current.weatherCode, current.isDay)}
        </span>
      </div>
    </section>
  );
}
