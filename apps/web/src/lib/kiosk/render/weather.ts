/** El tiempo: ahora fuera, cada habitación dentro, las próximas horas y la semana. */

import { html, type Raw } from '../html.ts';
import type { KioskData } from '../view.ts';
import { capitalize, formatDay, formatNumber, type RenderContext } from './common.ts';
import { weatherIcon } from './icons.ts';

function homeCard(ctx: RenderContext, data: KioskData): Raw {
  const { t, locale } = ctx;
  return html`<article class="card wx-home">
<h2>${t('atHome')}</h2>
${
    !data.home.ok
      ? html`<p class="muted">${t('unavailable')}</p>`
      : !data.home.value
        ? html`<p class="muted">${t('noClimate')}</p>`
        : html`<ul>${data.home.value.rooms.map(
            (r) => html`<li><span>${r.name}</span><b>${formatNumber(locale, r.temperature)}°</b></li>`,
          )}</ul>`
  }
</article>`;
}

export function renderWeather(ctx: RenderContext, data: KioskData): Raw {
  const { t, locale } = ctx;
  const w = data.weather.ok ? data.weather.value : null;
  const title = html`<header class="bar"><h1>${t('weather')}</h1></header>`;
  if (!w) {
    return html`${title}
<div class="wx-top"><article class="card wx-now"><p class="muted">${data.weather.ok ? t('noWeather') : t('unavailable')}</p></article>${homeCard(ctx, data)}</div>`;
  }
  return html`${title}
<div class="wx-top">
<article class="card wx-now sky-${w.isDay ? 'day' : 'night'}">
${weatherIcon(w.icon, w.isDay)}
<p class="wx-temp">${w.temperature}°</p>
<p class="wx-text"><b>${t(`wx_${w.icon}`)}</b>${w.feelsLike != null ? html`<br>${t('feelsLike', { t: w.feelsLike })}` : ''}${
    w.max != null && w.min != null ? html`<br>${t('maxMin', { max: w.max, min: w.min })}` : ''
  }</p>
</article>
${homeCard(ctx, data)}
</div>
<ol class="card wx-hours" aria-label="${t('nextHours')}">${w.hours.map(
    (h) => html`<li><span>${h.hour} h</span>${weatherIcon(h.icon, h.isDay)}<b>${h.temperature}°</b><small>${h.rain >= 20 ? `${h.rain} %` : ''}</small></li>`,
  )}</ol>
<ol class="wx-days" aria-label="${t('nextDays')}">${w.days.map(
    (d) => html`<li class="card"><span>${capitalize(formatDay(locale, d.day, { weekday: 'short' }))}</span>${weatherIcon(d.icon, true)}<b>${d.max}°</b><i>${d.min}°</i><small>${d.rain >= 20 ? `${d.rain} %` : ''}</small></li>`,
  )}</ol>`;
}
