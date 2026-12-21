/**
 * Códigos WMO de Open-Meteo a claves de texto, familias e iconos. Lógica pura:
 * la usan componentes de servidor y de cliente (el tooltip del gráfico).
 */

/**
 * Maps a WMO weather interpretation code to an i18n key under
 * `weather.conditions.*`.
 */
export function wmoToKey(code: number): string {
  if (code === 0) return 'clear';
  if (code === 1) return 'mainlyClear';
  if (code === 2) return 'partlyCloudy';
  if (code === 3) return 'overcast';
  if (code >= 45 && code <= 48) return 'fog';
  if (code >= 51 && code <= 55) return 'drizzle';
  if (code === 56 || code === 57) return 'freezingDrizzle';
  if (code >= 61 && code <= 65) return 'rain';
  if (code === 66 || code === 67) return 'freezingRain';
  if (code >= 71 && code <= 77) return 'snowFall';
  if (code >= 80 && code <= 82) return 'rainShowers';
  if (code === 85 || code === 86) return 'snowShowers';
  if (code >= 95) return 'thunderstorm';
  return 'unknown';
}

/**
 * Agrupa el código WMO en familias gruesas de condición.
 *
 * Sirve para decidir si el tiempo "ha cambiado" de una hora a la siguiente. La
 * previsión oscila constantemente entre despejado (0) y mayormente despejado
 * (1), que son iconos distintos pero el mismo tiempo a efectos prácticos.
 * Comparar familias evita marcar como cambio lo que sólo es ruido.
 */
export function wmoToFamily(code: number): string {
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code >= 45 && code <= 48) return 'fog';
  if (code >= 71 && code <= 77) return 'snow';
  if (code === 85 || code === 86) return 'snow';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
  if (code >= 95) return 'storm';
  return 'rain';
}

/**
 * Maps a WMO code to an emoji icon.
 * Pass `isDay = false` to get the night variant for clear sky.
 */
export function wmoToEmoji(code: number, isDay = true): string {
  if (code === 0) return isDay ? '☀️' : '🌙';
  if (code === 1) return isDay ? '🌤️' : '🌙';
  if (code === 2) return isDay ? '⛅' : '☁️';
  if (code === 3) return '☁️';
  if (code >= 45 && code <= 48) return '🌫️';
  if (code >= 51 && code <= 55) return '🌦️';
  if (code === 56 || code === 57) return '🌨️';
  if (code >= 61 && code <= 65) return '🌧️';
  if (code === 66 || code === 67) return '🌨️';
  if (code >= 71 && code <= 77) return '❄️';
  if (code >= 80 && code <= 82) return '🌦️';
  if (code === 85 || code === 86) return '🌨️';
  if (code >= 95) return '⛈️';
  return '🌡️';
}
