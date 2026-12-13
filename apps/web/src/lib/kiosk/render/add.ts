/**
 * Formularios para añadir un evento o una tarea desde la pantalla. Se abren con
 * una casilla (también sin JavaScript) y van arriba, porque el teclado del iPad
 * tapa la mitad de abajo.
 */

import { EVENT_CATEGORIES, TASK_EMOJIS } from '../../family-types.ts';
import { html, safeColor, type Raw } from '../html.ts';
import type { MemberView } from '../view.ts';
import { actionUrl, capitalize, formatDay, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

const chip = (type: 'radio' | 'checkbox', name: string, value: string, content: Raw | string, checked = false, label?: string): Raw =>
  html`<label class="chip"><input type="${type}" name="${name}" value="${value}"${label ? html` aria-label="${label}"` : ''}${checked ? ' checked' : ''}><span>${content}</span></label>`;

const memberName = (m: MemberView): Raw => html`<i class="dot" style="background:${safeColor(m.color)}"></i>${m.name}`;

function sheet(ctx: RenderContext, id: string, action: string, title: string, placeholder: string, max: number, body: Raw): Raw {
  const { t, token } = ctx;
  return html`<input type="checkbox" id="${id}" class="sheet-toggle" aria-label="${title}">
<label for="${id}" class="sheet-scrim" aria-hidden="true"></label>
<div class="sheet">
<form method="post" action="${actionUrl(token)}" data-kiosk="${action}" autocomplete="off" novalidate>
<input type="hidden" name="action" value="${action}">
<div class="sheet-row">
<input type="text" name="title" maxlength="${max}" class="sheet-title" placeholder="${placeholder}" aria-label="${placeholder}">
<button type="submit" class="btn primary">${t('save')}</button>
<label for="${id}" class="btn sq sheet-close" aria-label="${t('close')}">${icon('close')}</label>
</div>
<p class="sheet-error" hidden>${t('titleRequired')}</p>
${body}
</form>
</div>`;
}

export function eventSheet(ctx: RenderContext, days: string[], today: string, week: number, members: MemberView[]): Raw {
  const { t, locale } = ctx;
  const chosen = days.includes(today) ? today : days[0];
  return sheet(
    ctx,
    'add-event',
    'event.add',
    t('addEvent'),
    t('eventTitle'),
    120,
    html`<input type="hidden" name="w" value="${week}">
<div class="sheet-row">${days.map((d) =>
      chip('radio', 'day', d, `${capitalize(formatDay(locale, d, { weekday: 'short' }))} ${formatDay(locale, d, { day: 'numeric' })}`, d === chosen),
    )}<label class="field">${t('otherDay')}<input type="date" name="date"></label></div>
<div class="sheet-row"><label class="field">${t('time')}<input type="time" name="time"></label><span class="sheet-hint">${t('timeHint')}</span></div>
<div class="sheet-row">${members.map((m) => chip('checkbox', 'member', m.id, memberName(m)))}</div>
<div class="sheet-row">${EVENT_CATEGORIES.map((c) => chip('radio', 'category', c, t(`cat_${c}`), c === 'event'))}</div>
<p class="sheet-note">${t('savedInAvyra')}</p>`,
  );
}

export function taskSheet(ctx: RenderContext, members: MemberView[]): Raw {
  const { t, locale } = ctx;
  // El 1 de enero de 2024 fue lunes.
  const weekdays = [1, 2, 3, 4, 5, 6, 7].map((d) => formatDay(locale, `2024-01-0${d}`, { weekday: 'short' }));
  return sheet(
    ctx,
    'add-task',
    'task.add',
    t('addTask'),
    t('taskTitle'),
    80,
    html`<div class="sheet-row">${chip('radio', 'member', '', t('anyone'), true)}${members.map((m) => chip('radio', 'member', m.id, memberName(m)))}</div>
<div class="sheet-row">${chip('radio', 'when', 'today', t('today'), true)}${chip('radio', 'when', 'tomorrow', t('tomorrow'))}${chip('radio', 'when', 'daily', t('daily'))}</div>
<div class="sheet-row"><span class="sheet-hint">${t('orEvery')}</span>${weekdays.map((name, i) => chip('checkbox', 'wd', String(i), capitalize(name)))}</div>
<div class="sheet-row sheet-emojis">${chip('radio', 'emoji', '', '—', true, t('noEmoji'))}${TASK_EMOJIS.map((e) => chip('radio', 'emoji', e, e))}</div>`,
  );
}
