/** Menú lateral plegado. La casilla lo despliega también sin JavaScript. */

import { html, type Raw } from '../html.ts';
import { SECTIONS, type Section } from '../sections.ts';
import { actionUrl, baseUrl, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

export function renderNav(ctx: RenderContext, current: Section): Raw {
  const { t, token } = ctx;
  return html`<input type="checkbox" id="rail-open" class="rail-toggle" aria-label="${t('menu')}">
<nav class="rail" aria-label="${t('menu')}">
<label for="rail-open" class="rail-item rail-menu">${icon('menu')}<span class="rail-label">Avyra</span></label>
<div class="rail-list">${SECTIONS.map(
    (s) =>
      html`<a class="rail-item${s === current ? ' on' : ''}" href="${baseUrl(token)}?s=${s}" data-goto="${s}">${icon(s)}<span class="rail-label">${t(s)}</span></a>`,
  )}</div>
<form class="rail-away" method="post" action="${actionUrl(token)}" data-kiosk="screen.away" hidden>
<input type="hidden" name="action" value="screen.away">
<button type="submit" class="rail-item">${icon('leave')}<span class="rail-label">${t('leaving')}</span></button>
</form>
<a class="rail-item rail-rest" href="${baseUrl(token)}" data-rest>${icon('rest')}<span class="rail-label">${t('rest')}</span></a>
</nav>
<label for="rail-open" class="scrim" aria-hidden="true"></label>`;
}
