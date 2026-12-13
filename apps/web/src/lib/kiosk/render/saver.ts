/**
 * Salvapantallas: el cielo de fuera con la hora encima. Es un enlace al
 * calendario, así que sin JavaScript también se quita tocando.
 */

import { html, raw, type Raw } from '../html.ts';
import { orbPosition, skyPhase } from '../sky.ts';
import type { KioskData, WeatherView } from '../view.ts';
import { baseUrl, capitalize, fmt, formatNumber, formatTime, type RenderContext } from './common.ts';
import { icon, weatherIcon } from './icons.ts';

const CLOUD =
  '<path d="M46 62C20 62 2 50 4 36c2-13 19-18 32-12C40 8 58 0 76 4c15 3 25 13 28 26 4-6 13-9 22-7 12 3 19 12 18 22 13-1 28 4 28 11 0 5-9 6-22 6z"/>';

const cloud = (n: number): Raw =>
  raw(`<svg class="cloud cloud-${n}" viewBox="0 0 180 66" aria-hidden="true">${CLOUD}</svg>`);

/**
 * El suelo: tres lomas con perspectiva aérea, una casa con ventanas que se
 * encienden al anochecer o en un día gris y un grupo de cipreses. Los colores
 * los pone el CSS según la hora y el tiempo; nada se anima.
 */
const HILLS = raw(
  '<svg class="hills" viewBox="0 0 1024 260" preserveAspectRatio="none" aria-hidden="true">' +
    '<path class="hill-far" d="M0 88C90 70 170 58 260 66s130 26 220 20 160-34 260-32 140 24 220 20c30-2 50-6 64-8V260H0z"/>' +
    '<path class="ridge ridge-far" d="M0 88C90 70 170 58 260 66s130 26 220 20 160-34 260-32 140 24 220 20c30-2 50-6 64-8"/>' +
    '<g class="far-things">' +
    '<path d="M772 61V47l12-11 12 11v14zM789 44v-7.5h3.6V44z"/>' +
    '<path d="M806 62c-3 0-4.4-2.6-4.4-6 0-5 2.4-11 4.4-15 2 4 4.4 10 4.4 15 0 3.4-1.4 6-4.4 6zM815 62c-2.4 0-3.6-2-3.6-4.8 0-4 2-8.6 3.6-12 1.6 3.4 3.6 8 3.6 12 0 2.8-1.2 4.8-3.6 4.8z"/>' +
    '<path class="window" d="M775.5 50h5v5h-5zM787.5 50h5v5h-5z"/>' +
    '</g>' +
    '<path class="hill-mid" d="M0 128C80 112 160 104 250 112s170 22 270 16 180-28 280-24 150 22 224 14V260H0z"/>' +
    '<path class="ridge ridge-mid" d="M0 128C80 112 160 104 250 112s170 22 270 16 180-28 280-24 150 22 224 14"/>' +
    '<path class="grove" d="M50 124c-5 0-7-4-7-9.5 0-9 3.8-22 7-32 3.2 10 7 23 7 32 0 5.5-2 9.5-7 9.5zM64 122c-4 0-5.6-3.2-5.6-7.6 0-7.2 3-17 5.6-25 2.6 8 5.6 17.8 5.6 25 0 4.4-1.6 7.6-5.6 7.6zM78 120c-4.4 0-6.2-3.6-6.2-8.4 0-8 3.4-19 6.2-28 2.8 9 6.2 20 6.2 28 0 4.8-1.8 8.4-6.2 8.4z"/>' +
    '<path class="hill-near" d="M0 196C120 172 240 168 360 180s200 16 320 6 220-18 344-4V260H0z"/>' +
    '</svg>',
);

function skyClass(data: KioskData, weather: WeatherView | null): string {
  const now = formatTime('en-GB', data.now);
  const phase = skyPhase(now, weather?.sunrise ?? null, weather?.sunset ?? null);
  return `sky-${phase} wx-${weather?.icon ?? 'clear'}`;
}

export function renderSaver(ctx: RenderContext, data: KioskData): Raw {
  const { t, locale, token } = ctx;
  const weather = data.weather.ok ? data.weather.value : null;
  const home = data.home.ok ? data.home.value : null;
  const orb = orbPosition(formatTime('en-GB', data.now), weather?.sunrise ?? null, weather?.sunset ?? null);
  return html`<a id="kiosk-saver" class="saver ${skyClass(data, weather)}" href="${baseUrl(token)}?s=calendar" aria-label="${t('saverOpen')}">
<span class="sky" aria-hidden="true">
<span class="stars stars-1"></span><span class="stars stars-2"></span>
<span class="orb${orb.moon ? ' moon' : ''}" style="left:${orb.x}%;top:${orb.y}%"></span>
${[cloud(1), cloud(2), cloud(3)]}
<span class="fall"></span><span class="flurry"></span>
${HILLS}
</span>
<span class="saver-face">
<span class="saver-clock" data-clock>${formatTime(locale, data.now)}</span>
<span class="saver-date" data-date>${capitalize(fmt(locale, { weekday: 'long', day: 'numeric', month: 'long' }, data.now))}</span>
</span>
<span class="saver-temps">${
    weather
      ? html`<span class="temp temp-out">${weatherIcon(weather.icon, weather.isDay)}<b>${weather.temperature}°</b><span class="temp-label">${t('outside')}<br>${t(`wx_${weather.icon}`)}</span></span>`
      : ''
  }${
    home
      ? html`<span class="temp temp-home">${icon('home')}<b>${formatNumber(locale, home.average)}°</b><span class="temp-label">${t('atHome')}</span></span>`
      : ''
  }</span>
</a>`;
}
