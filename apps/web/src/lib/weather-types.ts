/**
 * Tipos del parte meteorológico. Sin dependencias para que los compartan el
 * servidor (`weather.ts`), los componentes de cliente y los tests de `node --test`.
 */

export interface WeatherCurrent {
  temperature: number;
  feelsLike: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  isDay: boolean;
  precipitation: number;
}

export interface WeatherData {
  locationName: string;
  current: WeatherCurrent;
  /** Next 24 hours, starting from current hour */
  hourly: HourlyPoint[];
  /** Every hour (00:00–23:00) of the current local day — used for the day chart */
  todayHourly: HourlyPoint[];
  /** Local ISO timestamp of the current observation, e.g. "2026-05-31T14:30" */
  currentTime: string;
  /** 10-day daily forecast, today first */
  daily: DailyForecast[];
  /** Derived severe-weather alerts for the next 3 days */
  alerts: WeatherAlert[];
}

export interface HourlyPoint {
  /** ISO timestamp e.g. "2025-06-01T14:00" */
  time: string;
  temperature: number;
  weatherCode: number;
  precipitationProbability: number;
  /** Precipitación prevista en esa hora, en mm. */
  precipitation: number;
  isDay: boolean;
}

export interface DailyForecast {
  /** ISO date e.g. "2025-06-01" */
  date: string;
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  precipitationSum: number;
  precipitationProbability: number;
  uvIndex: number;
  /** Hora local del sitio, p. ej. "2025-06-01T06:47". */
  sunrise?: string;
  sunset?: string;
  /** Duración del día en segundos. */
  daylightDuration?: number;
}

export interface WeatherAlert {
  type: 'thunderstorm' | 'heavy_rain' | 'snow';
  date: string;
}

// ─── Sección del tiempo ─────────────────────────────────────────────────────

/** Una hora con todas las variables que usan las tarjetas de la sección. */
export interface DetailHour extends HourlyPoint {
  feelsLike: number;
  humidity: number;
  dewPoint: number;
  /** Metros. */
  visibility: number;
  /** hPa a nivel del mar. */
  pressure: number;
  windSpeed: number;
  /** Grados desde los que sopla (0 = norte). */
  windDirection: number;
  windGusts: number;
  uvIndex: number;
}

export interface DetailCurrent extends WeatherCurrent {
  windDirection: number;
  windGusts: number;
  pressure: number;
  uvIndex: number;
  dewPoint: number;
  visibility: number;
}

export type PressureTrend = 'rising' | 'falling' | 'steady';

export interface WeatherDetail extends Omit<WeatherData, 'current' | 'hourly'> {
  current: DetailCurrent;
  /** Próximas 24 horas desde la actual. */
  hourly: DetailHour[];
  latitude: number;
  longitude: number;
  /** Zona IANA del sitio, p. ej. "Europe/Madrid". */
  timezone: string;
  /** Desfase del sitio respecto a UTC, en segundos. */
  utcOffsetSeconds: number;
  /** Las 24 horas de cada día del parte, por fecha local. */
  dayHours: Record<string, DetailHour[]>;
  rainLast24h: number;
  rainNext24h: number;
  pressureTrend: PressureTrend;
}

// ─── Calidad del aire ───────────────────────────────────────────────────────

export type Pollutant = 'pm2_5' | 'pm10' | 'no2' | 'o3' | 'so2';
export type PollenType = 'alder' | 'birch' | 'grass' | 'mugwort' | 'olive' | 'ragweed';
export type PollenLevel = 'none' | 'low' | 'moderate' | 'high';

export interface AirQuality {
  /** Índice europeo (EAQI). */
  aqi: number;
  dominant: Pollutant | null;
  /** `null` si el proveedor no cubre el polen en esa zona. */
  pollen: { type: PollenType | null; value: number; level: PollenLevel } | null;
}

// ─── Radar ──────────────────────────────────────────────────────────────────

export interface RadarFrame {
  /** Segundos Unix. */
  time: number;
  path: string;
}

export interface RadarFrames {
  host: string;
  frames: RadarFrame[];
}
