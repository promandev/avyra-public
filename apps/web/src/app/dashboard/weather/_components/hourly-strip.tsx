import { Fragment } from 'react';
import { Sunrise, Sunset } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { wmoToEmoji, wmoToFamily } from '@/lib/weather-codes';
import { slotSunEvents } from '@/lib/weather-derive';
import type { WeatherDetail } from '@/lib/weather-types';

/**
 * Próximas 24 horas, como en la portada (el icono sólo donde cambia el tiempo)
 * y con el amanecer y el ocaso intercalados en el minuto en que caen.
 */
export async function HourlyStrip({ weather }: { weather: WeatherDetail }) {
  const t = await getTranslations('weather');
  const hours = weather.hourly;
  const events = slotSunEvents(hours, weather.daily.slice(0, 2), weather.currentTime);
  const currentHourKey = weather.currentTime.slice(0, 13);

  return (
    <section className="glass rounded-2xl p-5">
      <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t('hourlyForecast')}
      </h2>
      <div className="styled-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1 pb-2">
        {hours.map((point, i) => {
          const isNow = point.time.slice(0, 13) === currentHourKey;
          const changed =
            i === 0 || wmoToFamily(point.weatherCode) !== wmoToFamily(hours[i - 1]!.weatherCode);
          const after = events.filter((e) => e.afterIndex === i);
          return (
            <Fragment key={point.time}>
              <div
                className={[
                  'flex min-w-[62px] shrink-0 flex-col items-center gap-1.5 rounded-xl px-2 py-2.5',
                  isNow ? 'bg-primary/10 ring-1 ring-primary/25' : '',
                ].join(' ')}
              >
                <span className={`text-xs font-medium ${isNow ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {isNow ? t('now') : point.time.slice(11, 16)}
                </span>
                <span className="flex h-6 items-center text-xl leading-none">
                  {changed ? wmoToEmoji(point.weatherCode, point.isDay) : ''}
                </span>
                <span className="tnum text-base font-semibold">{point.temperature}°</span>
                <span className="tnum flex h-4 items-center text-xs text-state-cool-fg">
                  {point.precipitationProbability > 0 ? `${point.precipitationProbability}%` : ''}
                </span>
              </div>
              {after.map((e) => {
                const Icon = e.kind === 'sunrise' ? Sunrise : Sunset;
                return (
                  <div
                    key={`${e.kind}-${e.time}`}
                    className="flex min-w-[62px] shrink-0 flex-col items-center gap-1.5 rounded-xl px-2 py-2.5"
                  >
                    <span className="tnum text-xs font-medium text-state-light-fg">{e.time}</span>
                    <Icon className="size-6 text-state-light-fg" aria-hidden="true" />
                    <span className="text-xs font-medium text-muted-foreground">
                      {t(e.kind === 'sunrise' ? 'section.sunrise' : 'section.sunset')}
                    </span>
                    <span className="h-4" />
                  </div>
                );
              })}
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
