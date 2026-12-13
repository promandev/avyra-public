/** Menú lateral plegado. La casilla lo despliega también sin JavaScript. */

import { madridHour } from '../../madrid-time.ts';
import { html, type Raw } from '../html.ts';
import { SECTIONS } from '../sections.ts';
import type { KioskData } from '../view.ts';
import { actionUrl, baseUrl, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

/** Sólo dentro de la app: el brillo es el del iPad. Cambia el de día o el de noche. */
function brightness(ctx: RenderContext, data: KioskData): Raw | string {
  const { t, token } = ctx;
  if (!data.screen) return '';
  const hour = madridHour(data.now);
  const value = hour >= 22 || hour < 7 ? data.screen.nightBrightness : data.screen.dayBrightness;
  const step = (direction: 'up' | 'down', name: 'plus' | 'minus', label: string) =>
    html`<form method="post" action="${actionUrl(token)}" data-kiosk="screen.brightness">
<input type="hidden" name="action" value="screen.brightness">
<input type="hidden" name="direction" value="${direction}">
<button type="submit" aria-label="${label}">${icon(name)}</button>
</form>`;
  return html`<div class="rail-light" hidden>
<label for="rail-open" class="light-icon" aria-label="${t('brightness')}">${icon('sun')}</label>
${step('down', 'minus', t('dimmer'))}<b data-brightness>${value}%</b>${step('up', 'plus', t('brighter'))}
</div>`;
}

export function renderNav(ctx: RenderContext, data: KioskData): Raw {
  const { t, token } = ctx;
  const current = data.section;
  return html`<input type="checkbox" id="rail-open" class="rail-toggle" aria-label="${t('menu')}">
<nav class="rail" aria-label="${t('menu')}">
<label for="rail-open" class="rail-item rail-menu">${icon('menu')}<span class="rail-label">Avyra</span></label>
<div class="rail-list">${SECTIONS.map(
    (s) =>
      html`<a class="rail-item${s === current ? ' on' : ''}" href="${baseUrl(token)}?s=${s}" data-goto="${s}">${icon(s)}<span class="rail-label">${t(s)}</span></a>`,
  )}</div>
${brightness(ctx, data)}
<form class="rail-away" method="post" action="${actionUrl(token)}" data-kiosk="screen.away" hidden>
<input type="hidden" name="action" value="screen.away">
<button type="submit" class="rail-item">${icon('leave')}<span class="rail-label">${t('leaving')}</span></button>
</form>
<a class="rail-item rail-rest" href="${baseUrl(token)}" data-rest>${icon('rest')}<span class="rail-label">${t('rest')}</span></a>
</nav>
<label for="rail-open" class="scrim" aria-hidden="true"></label>`;
}
