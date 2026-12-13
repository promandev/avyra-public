/** La primera lista de la compra, en dos columnas. */

import { SHOPPING_ITEM_MAX } from '../action-input.ts';
import { html, type Raw } from '../html.ts';
import type { KioskData } from '../view.ts';
import { actionUrl, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

const PENDING_SHOWN = 30;
const DONE_SHOWN = 8;

export function renderShopping(ctx: RenderContext, data: KioskData): Raw {
  const { t, token } = ctx;
  const list = data.shopping.ok ? data.shopping.value : null;
  if (!list) {
    return html`<header class="bar"><h1>${t('shopping')}</h1></header>
<p class="empty">${data.shopping.ok ? t('noLists') : t('unavailable')}</p>`;
  }
  const shown = [
    ...list.items.filter((i) => !i.done).slice(0, PENDING_SHOWN),
    ...list.items.filter((i) => i.done).slice(0, DONE_SHOWN),
  ];
  return html`<header class="bar">
<h1>${list.listName}</h1>
<form method="post" action="${actionUrl(token)}" data-kiosk="shopping.add" class="add">
<input type="hidden" name="action" value="shopping.add">
<input type="hidden" name="list" value="${list.listId}">
<input type="text" name="item" maxlength="${SHOPPING_ITEM_MAX}" required autocomplete="off" placeholder="${t('itemPlaceholder')}">
<button type="submit" class="btn primary">${icon('plus')}${t('add')}</button>
</form>
</header>
${
    shown.length === 0
      ? html`<p class="empty">${t('noItems')}</p>`
      : html`<div class="scroll"><div class="items">${shown.map(
          (i) => html`<form method="post" action="${actionUrl(token)}" data-kiosk="shopping.toggle">
<input type="hidden" name="action" value="shopping.toggle">
<input type="hidden" name="list" value="${list.listId}">
<input type="hidden" name="uid" value="${i.uid}">
<input type="hidden" name="done" value="${i.done ? '0' : '1'}">
<button type="submit" class="check item${i.done ? ' done' : ''}" aria-pressed="${i.done ? 'true' : 'false'}"><span class="box">${icon('check')}</span><span class="label">${i.summary}</span></button>
</form>`,
        )}</div></div>`
  }`;
}
