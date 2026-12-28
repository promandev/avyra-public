import 'server-only';

import type {
  AirQuality,
  DailyForecast,
  DetailHour,
  HourlyPoint,
  Pollutant,
  RadarFrames,
  WeatherAlert,
  WeatherData,
  WeatherDetail,
} from './weather-types';
import {
  dominantPollutant,
  groupHoursByDate,
  pollenSummary,
  pressureTrend,
  rainAround,
} from './weather-derive';

export type * from './weather-types';
export { wmoToEmoji, wmoToFamily, wmoToKey } from './weather-codes';

/**
 * Ningún proveedor puede dejar una página colgada: pasado este plazo se da el
 * parte por no disponible y se pinta el aviso de "sin datos".
 */
const UPSTREAM_TIMEOUT_MS = 8000;

// ─── Geocoding via Nominatim (OpenStreetMap) ──────────────────────────────

interface Geo {
  lat: number;
  lon: number;
  displayName: string;
}

async function geocode(query: string): Promise<Geo | null> {
  try {
    const url =
      'https://nominatim.openstreetmap.org/search?' +
      new URLSearchParams({
        q: query,
        format: 'json',
        limit: '1',
        addressdetails: '0',
      });

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Avyra/1.0 home-automation-app contact@avyra.app',
        'Accept-Language': 'es,en',
      },
      next: { revalidate: 86400 }, // Cache geocoding 24 h
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) return null;

    const data: Array<{ lat: string; lon: string; display_name: string }> =
      await res.json();
    if (!data.length || !data[0]) return null;

    const first = data[0];
    // Show first part + country from the display_name
    const parts = first.display_name.split(',').map((s) => s.trim());
    const displayName: string =
      parts.length >= 2
        ? `${parts[0]}, ${parts[parts.length - 1]}`
        : (parts[0] ?? query);

    return {
      lat: parseFloat(first.lat),
      lon: parseFloat(first.lon),
      displayName,
    };
  } catch {
    return null;
  }
}

/** Dónde está la casa, para calcular el sol. `null` si no se puede saber. */
export async function coordinatesOf(location: string): Promise<{ lat: number; lon: number } | null> {
  return geocode(location);
}

// ─── Forecast via Open-Meteo (free, no API key) ────────────────────────────

/**
 * Una sola petición con todo lo que usan la portada, el kiosco y la sección del
 * tiempo. Como la URL es siempre la misma para un sitio, la caché de `fetch`
 * guarda una única entrada que comparten las tres: un viaje a Open-Meteo cada
 * 30 minutos por hogar, no tres.
 *
 * `past_days=1` trae el día de ayer para sumar la lluvia de las últimas 24 h;
 * todo lo demás se ancla a `current.time`, así que ese día extra no desplaza
 * "hoy" ni la tira de próximas horas.
 */
async function fetchForecast(geo: Geo): Promise<RawForecast | null> {
  const params = new URLSearchParams({
    latitude: geo.lat.toString(),
    longitude: geo.lon.toString(),
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'weather_code',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'pressure_msl',
    ].join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'relative_humidity_2m',
      'dew_point_2m',
      'precipitation_probability',
      'precipitation',
      'weather_code',
      'visibility',
      'pressure_msl',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'uv_index',
      'is_day',
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'precipitation_sum',
      'precipitation_probability_max',
      'uv_index_max',
      'sunrise',
      'sunset',
      'daylight_duration',
    ].join(','),
    timezone: 'auto',
    past_days: '1',
    forecast_days: '10',
  });

  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
      next: { revalidate: 1800 }, // Cache 30 min
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as RawForecast;
  } catch {
    return null;
  }
}

/** Lo que devuelve Open-Meteo; los arrays horarios y diarios van en paralelo. */
interface RawForecast {
  timezone: string;
  utc_offset_seconds: number;
  current: Record<string, number | string>;
  hourly: Record<string, Array<number | null>> & { time: string[] };
  daily: Record<string, Array<number | string | null>> & { time: string[] };
}

const num = (value: number | string | null | undefined, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Todo lo que se deriva del parte en bruto, para la portada y para la sección. */
interface ParsedForecast {
  currentTime: string;
  todayDate: string;
  allHours: DetailHour[];
  daily: DailyForecast[];
  data: WeatherData;
}

function parseForecast(raw: RawForecast, geo: Geo): ParsedForecast {
  const h = raw.hourly;
  const allHours: DetailHour[] = h.time.map((time, i) => ({
    time,
    temperature: Math.round(num(h.temperature_2m?.[i])),
    weatherCode: num(h.weather_code?.[i]),
    precipitationProbability: num(h.precipitation_probability?.[i]),
    precipitation: Math.round(num(h.precipitation?.[i]) * 10) / 10,
    isDay: num(h.is_day?.[i], 1) === 1,
    feelsLike: Math.round(num(h.apparent_temperature?.[i])),
    humidity: num(h.relative_humidity_2m?.[i]),
    dewPoint: Math.round(num(h.dew_point_2m?.[i])),
    visibility: num(h.visibility?.[i]),
    pressure: Math.round(num(h.pressure_msl?.[i])),
    windSpeed: Math.round(num(h.wind_speed_10m?.[i])),
    windDirection: num(h.wind_direction_10m?.[i]),
    windGusts: Math.round(num(h.wind_gusts_10m?.[i])),
    uvIndex: Math.round(num(h.uv_index?.[i]) * 10) / 10,
  }));

  // Times come back in the location's own timezone (timezone=auto), so we
  // anchor "today" / "now" to the API's current timestamp rather than the
  // server clock (which may sit in a different timezone).
  const currentTime = String(raw.current.time); // "2026-05-31T14:30"
  const todayDate = currentTime.slice(0, 10); // "2026-05-31"
  const currentHourKey = currentTime.slice(0, 13); // "2026-05-31T14"

  // Full current day, hour by hour, for the temperature/rain chart.
  const todayHourly = allHours.filter((p) => p.time.slice(0, 10) === todayDate).map(toHourlyPoint);

  // Next-24-hour strip, starting from the current hour.
  const startIdx = allHours.findIndex((p) => p.time.slice(0, 13) >= currentHourKey);
  const next24 = startIdx >= 0 ? allHours.slice(startIdx, startIdx + 24) : allHours.slice(0, 24);

  const d = raw.daily;
  const daily: DailyForecast[] = d.time
    .map((date, i) => ({
      date,
      weatherCode: num(d.weather_code?.[i]),
      tempMax: Math.round(num(d.temperature_2m_max?.[i])),
      tempMin: Math.round(num(d.temperature_2m_min?.[i])),
      precipitationSum: Math.round(num(d.precipitation_sum?.[i]) * 10) / 10,
      precipitationProbability: num(d.precipitation_probability_max?.[i]),
      uvIndex: Math.round(num(d.uv_index_max?.[i])),
      sunrise: (d.sunrise?.[i] as string | null) ?? undefined,
      sunset: (d.sunset?.[i] as string | null) ?? undefined,
      daylightDuration: num(d.daylight_duration?.[i]) || undefined,
    }))
    // `past_days=1` también añade ayer al diario: fuera, la previsión empieza hoy.
    .filter((day) => day.date >= todayDate);

  // Derive alerts from weather codes in the next 3 days
  const alerts: WeatherAlert[] = daily.slice(0, 3).flatMap((day): WeatherAlert[] => {
    const c = day.weatherCode;
    if (c >= 95) return [{ type: 'thunderstorm', date: day.date }];
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return [{ type: 'snow', date: day.date }];
    if (c === 63 || c === 65 || c === 67 || c === 82) return [{ type: 'heavy_rain', date: day.date }];
    return [];
  });

  const c = raw.current;
  const data: WeatherData = {
    locationName: geo.displayName,
    current: {
      temperature: Math.round(num(c.temperature_2m)),
      feelsLike: Math.round(num(c.apparent_temperature)),
      humidity: num(c.relative_humidity_2m),
      windSpeed: Math.round(num(c.wind_speed_10m)),
      weatherCode: num(c.weather_code),
      isDay: num(c.is_day, 1) === 1,
      precipitation: num(c.precipitation),
    },
    hourly: next24.map(toHourlyPoint),
    todayHourly,
    currentTime,
    daily,
    alerts,
  };

  return { currentTime, todayDate, allHours, daily, data };
}

/** La portada y el kiosco sólo necesitan estas variables de cada hora. */
function toHourlyPoint(p: DetailHour): HourlyPoint {
  return {
    time: p.time,
    temperature: p.temperature,
    weatherCode: p.weatherCode,
    precipitationProbability: p.precipitationProbability,
    precipitation: p.precipitation,
    isDay: p.isDay,
  };
}

/**
 * Fetches current conditions + 24-hour hourly + 10-day daily forecast.
 * Returns null if the location cannot be geocoded or the API is unreachable.
 */
export async function getWeatherForLocation(location: string): Promise<WeatherData | null> {
  try {
    const geo = await geocode(location);
    if (!geo) return null;
    const raw = await fetchForecast(geo);
    if (!raw) return null;
    return parseForecast(raw, geo).data;
  } catch {
    return null;
  }
}

/**
 * Todo lo de `getWeatherForLocation` y además lo que piden las tarjetas de la
 * sección del tiempo. Sale de la misma petición cacheada.
 */
export async function getWeatherDetail(location: string): Promise<WeatherDetail | null> {
  try {
    const geo = await geocode(location);
    if (!geo) return null;
    const raw = await fetchForecast(geo);
    if (!raw) return null;

    const { currentTime, allHours, daily, data } = parseForecast(raw, geo);
    const currentHourKey = currentTime.slice(0, 13);
    const nowIdx = Math.max(
      0,
      allHours.findIndex((p) => p.time.slice(0, 13) === currentHourKey),
    );
    const nowHour = allHours[nowIdx];
    const c = raw.current;
    const rain = rainAround(allHours, nowIdx);

    return {
      ...data,
      current: {
        ...data.current,
        windDirection: num(c.wind_direction_10m, nowHour?.windDirection ?? 0),
        windGusts: Math.round(num(c.wind_gusts_10m, nowHour?.windGusts ?? 0)),
        pressure: Math.round(num(c.pressure_msl, nowHour?.pressure ?? 0)),
        uvIndex: nowHour?.uvIndex ?? 0,
        dewPoint: nowHour?.dewPoint ?? 0,
        visibility: nowHour?.visibility ?? 0,
      },
      hourly: allHours.slice(nowIdx, nowIdx + 24),
      latitude: geo.lat,
      longitude: geo.lon,
      timezone: raw.timezone,
      utcOffsetSeconds: num(raw.utc_offset_seconds),
      dayHours: groupHoursByDate(
        allHours,
        daily.map((day) => day.date),
      ),
      rainLast24h: rain.last,
      rainNext24h: rain.next,
      pressureTrend: pressureTrend(allHours, nowIdx),
    };
  } catch {
    return null;
  }
}

// ─── Air quality via Open-Meteo ────────────────────────────────────────────

/**
 * Índice europeo de calidad del aire y polen de hoy. Es una lectura aparte y
 * opcional: si falla, la sección se queda sin esas dos tarjetas y nada más.
 */
export async function getAirQuality(lat: number, lon: number): Promise<AirQuality | null> {
  const params = new URLSearchParams({
    latitude: lat.toString(),
    longitude: lon.toString(),
    current: [
      'european_aqi',
      'european_aqi_pm2_5',
      'european_aqi_pm10',
      'european_aqi_nitrogen_dioxide',
      'european_aqi_ozone',
      'european_aqi_sulphur_dioxide',
    ].join(','),
    hourly: [
      'alder_pollen',
      'birch_pollen',
      'grass_pollen',
      'mugwort_pollen',
      'olive_pollen',
      'ragweed_pollen',
    ].join(','),
    timezone: 'auto',
    forecast_days: '1',
  });

  try {
    const res = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`, {
      next: { revalidate: 1800 },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw: any = await res.json();
    const aqi = raw?.current?.european_aqi;
    if (typeof aqi !== 'number') return null;

    const subIndices: Record<Pollutant, number | null> = {
      pm2_5: raw.current.european_aqi_pm2_5 ?? null,
      pm10: raw.current.european_aqi_pm10 ?? null,
      no2: raw.current.european_aqi_nitrogen_dioxide ?? null,
      o3: raw.current.european_aqi_ozone ?? null,
      so2: raw.current.european_aqi_sulphur_dioxide ?? null,
    };

    return {
      aqi: Math.round(aqi),
      dominant: dominantPollutant(subIndices),
      pollen: pollenSummary({
        alder: raw.hourly?.alder_pollen ?? [],
        birch: raw.hourly?.birch_pollen ?? [],
        grass: raw.hourly?.grass_pollen ?? [],
        mugwort: raw.hourly?.mugwort_pollen ?? [],
        olive: raw.hourly?.olive_pollen ?? [],
        ragweed: raw.hourly?.ragweed_pollen ?? [],
      }),
    };
  } catch {
    return null;
  }
}

// ─── Radar via RainViewer ──────────────────────────────────────────────────

/**
 * Lista de fotogramas de radar de las últimas ~2 h. El plan gratuito de
 * RainViewer sólo da fotogramas pasados y teselas hasta zoom 7.
 */
export async function getRadarFrames(): Promise<RadarFrames | null> {
  try {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw: any = await res.json();
    const host = typeof raw?.host === 'string' ? raw.host : null;
    const past: unknown = raw?.radar?.past;
    if (!host || !Array.isArray(past)) return null;
    const frames = past
      .filter(
        (f): f is { time: number; path: string } =>
          typeof f?.time === 'number' && typeof f?.path === 'string',
      )
      .map((f) => ({ time: f.time, path: f.path }));
    return frames.length ? { host, frames } : null;
  } catch {
    return null;
  }
}
