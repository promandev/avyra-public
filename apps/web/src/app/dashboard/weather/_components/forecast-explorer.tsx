'use client';

import { useRef, useState } from 'react';
import { Umbrella } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { WeatherDayChart } from '../../_components/weather-day-chart';
import { wmoToEmoji } from '@/lib/weather-codes';
import { rangePosition, rangeScale } from '@/lib/weather-derive';
import type { HourlyPoint } from '@/lib/weather-types';

export interface ExplorerDay {
  date: string;
  /** "Hoy", "Mañana", "mié 23". */
  label: string;
  /** "miércoles, 23 de diciembre", para lectores de pantalla y el título del gráfico. */
  weekday: string;
  weatherCode: number;
  tempMin: number;
  tempMax: number;
  precipitationProbability: number;
}

/**
 * Gráfico de un día con selector de los diez y, debajo, la lista de diez días
 * con sus barras de temperatura. Elegir un día en cualquiera de los dos
 * cambia el gráfico; desde la lista, además, se lleva el gráfico a la vista.
 */
export function ForecastExplorer({
  days,
  dayHours,
  currentTime,
  currentTemperature,
}: {
  days: ExplorerDay[];
  dayHours: Record<string, HourlyPoint[]>;
  currentTime: string;
  currentTemperature: number;
}) {
  const t = useTranslations('weather');
  const [selected, setSelected] = useState(days[0]?.date ?? '');
  const chartRef = useRef<HTMLElement>(null);

  const todayDate = days[0]?.date;
  const day = days.find((d) => d.date === selected) ?? days[0];
  const points = dayHours[selected] ?? [];
  const isToday = selected === todayDate;
  const scale = rangeScale(days);
  const chartTitle = isToday ? t('dayChart') : t('section.dayChartFor', { day: day?.weekday ?? '' });

  const pickFromList = (date: string) => {
    setSelected(date);
    chartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    // Lado a lado sólo cuando el gráfico cabe a su tamaño natural (720 px) junto
    // a una lista de 22 rem, que con el menú lateral es a partir de 2xl. Por
    // debajo, uno encima del otro y, desde lg, la lista en dos columnas de cinco
    // días. `grid-cols-1` (minmax 0) evita que el ancho mínimo del gráfico
    // ensanche la columna y saque las tarjetas de la pantalla.
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section ref={chartRef} className="glass flex min-w-0 scroll-mt-24 flex-col rounded-2xl p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {isToday ? t('dayChart') : t('section.dayChartShort', { day: day?.label ?? '' })}
        </h2>

        <div
          className="styled-scrollbar -mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label={t('section.daySelector')}
        >
          {days.map((d) => {
            const active = d.date === selected;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setSelected(d.date)}
                aria-pressed={active}
                aria-label={d.weekday}
                className={[
                  'shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors',
                  active
                    ? 'border-primary/40 bg-primary/15 font-medium text-foreground'
                    : 'border-border/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                ].join(' ')}
              >
                {d.label}
              </button>
            );
          })}
        </div>

        {/* Junto a la lista, la tarjeta se estira a su alto: el gráfico queda centrado. */}
        <div className="flex flex-1 flex-col justify-center">
          {points.length >= 2 ? (
            <WeatherDayChart points={points} currentTime={currentTime} title={chartTitle} showNow={isToday} fluid />
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('noData')}</p>
          )}
        </div>
      </section>

      <section className="glass min-w-0 rounded-2xl p-5">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('tenDayForecast')}
        </h2>
        <ul className="lg:grid lg:grid-flow-col lg:grid-rows-5 lg:gap-x-8 2xl:block">
          {days.map((d, i) => {
            const active = d.date === selected;
            const left = rangePosition(d.tempMin, scale) * 100;
            const right = rangePosition(d.tempMax, scale) * 100;
            const isTodayRow = d.date === todayDate;
            const dot = isTodayRow ? rangePosition(currentTemperature, scale) * 100 : null;
            return (
              <li
                key={d.date}
                // Separadores entre filas; en dos columnas, la sexta encabeza la segunda y va sin línea.
                className={
                  i === 0 ? undefined : i === 5 ? 'border-t border-border/50 lg:border-t-0 2xl:border-t' : 'border-t border-border/50'
                }
              >
                <button
                  type="button"
                  onClick={() => pickFromList(d.date)}
                  aria-pressed={active}
                  aria-label={t('section.dayRow', {
                    day: d.weekday,
                    min: d.tempMin,
                    max: d.tempMax,
                    prob: d.precipitationProbability,
                  })}
                  className={[
                    'grid w-full grid-cols-[3.75rem_2rem_2.5rem_2rem_1fr_2rem] items-center gap-2 rounded-xl px-2 py-2.5 text-left transition-colors 2xl:py-1.5',
                    active ? 'bg-primary/10' : 'hover:bg-accent/60',
                  ].join(' ')}
                >
                  <span className={`truncate text-sm ${active ? 'font-semibold' : 'font-medium'}`}>{d.label}</span>
                  <span className="text-xl leading-none" aria-hidden="true">
                    {wmoToEmoji(d.weatherCode)}
                  </span>
                  <span className="tnum flex items-center gap-0.5 text-xs text-state-cool-fg">
                    {d.precipitationProbability >= 20 && (
                      <>
                        <Umbrella className="size-3" aria-hidden="true" />
                        {d.precipitationProbability}%
                      </>
                    )}
                  </span>
                  <span className="tnum text-right text-sm text-muted-foreground">{d.tempMin}°</span>
                  <span className="relative h-1.5 rounded-full bg-foreground/10" aria-hidden="true">
                    <span
                      className="absolute inset-y-0 rounded-full bg-gradient-to-r from-state-cool via-state-live to-state-light"
                      style={{ left: `${left}%`, right: `${100 - right}%` }}
                    />
                    {dot !== null && (
                      <span
                        className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card"
                        style={{ left: `${dot}%` }}
                      />
                    )}
                  </span>
                  <span className="tnum text-right text-sm font-semibold">{d.tempMax}°</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
