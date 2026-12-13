/** Del parte meteorológico y los climatizadores a lo que pinta el kiosco. Lógica pura. */

import type { WeatherData } from '../weather';
import type { HomeView, WeatherIcon, WeatherView } from './view.ts';

const HOURS_SHOWN = 12;
const DAYS_SHOWN = 7;

/** Código WMO de Open-Meteo a uno de los ocho cielos que sabe dibujar el kiosco. */
export function wmoToIcon(code: number): WeatherIcon {
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'rain';
}

/** "2026-12-16T08:31" → "08:31". */
const hourOf = (stamp: string | undefined): string | null => stamp?.slice(11, 16) || null;

export function toWeatherView(data: WeatherData): WeatherView {
  const sun = new Map(data.daily.map((d) => [d.date, d]));
  const today = sun.get(data.currentTime.slice(0, 10)) ?? data.daily[0];
  const isDayAt = (stamp: string) => {
    const day = sun.get(stamp.slice(0, 10));
    if (!day?.sunrise || !day.sunset) {
      const hour = Number(stamp.slice(11, 13));
      return hour >= 8 && hour < 20;
    }
    return stamp >= day.sunrise && stamp < day.sunset;
  };
  return {
    icon: wmoToIcon(data.current.weatherCode),
    isDay: data.current.isDay,
    temperature: Math.round(data.current.temperature),
    feelsLike: Math.round(data.current.feelsLike),
    max: today?.tempMax ?? null,
    min: today?.tempMin ?? null,
    sunrise: hourOf(today?.sunrise),
    sunset: hourOf(today?.sunset),
    hours: data.hourly.slice(0, HOURS_SHOWN).map((h) => ({
      hour: h.time.slice(11, 16),
      temperature: h.temperature,
      icon: wmoToIcon(h.weatherCode),
      isDay: isDayAt(h.time),
      rain: h.precipitationProbability,
    })),
    days: data.daily.slice(0, DAYS_SHOWN).map((d) => ({
      day: d.date,
      icon: wmoToIcon(d.weatherCode),
      max: d.tempMax,
      min: d.tempMin,
      rain: d.precipitationProbability,
    })),
  };
}

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/**
 * La temperatura de casa: media de lo que miden termostatos y aires.
 * `null` si el hogar no tiene ninguno; lanza si los hay y ninguno contesta.
 */
export function indoorSummary(rooms: { name: string; temperature: number | null }[]): HomeView | null {
  if (rooms.length === 0) return null;
  const read = rooms.flatMap((r) =>
    r.temperature != null && Number.isFinite(r.temperature)
      ? [{ name: r.name, temperature: oneDecimal(r.temperature) }]
      : [],
  );
  if (read.length === 0) throw new Error('no temperature readings');
  return {
    average: oneDecimal(read.reduce((sum, r) => sum + r.temperature, 0) / read.length),
    rooms: read,
  };
}
