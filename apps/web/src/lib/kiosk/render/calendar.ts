/** La semana como un taco de calendario: siete hojas de lunes a domingo. */

import type { AgendaEntry } from '../../family-types.ts';
import { html, safeColor, type Raw } from '../html.ts';
import { WEEK_MAX, WEEK_MIN } from '../sections.ts';
import type { CalendarView, KioskData, MemberView } from '../view.ts';
import { eventSheet } from './add.ts';
import {
  actionUrl,
  baseUrl,
  capitalize,
  formatDay,
  formatNumber,
  formatRange,
  formatTime,
  tint,
  type RenderContext,
} from './common.ts';
import { icon, type IconName } from './icons.ts';

/** La hoja de hoy es más ancha; las demás se reparten el resto. */
const TODAY_WIDTH = '1.75fr';

export function entryTitle(ctx: RenderContext, entry: AgendaEntry): string {
  if (entry.source === 'birthday') return ctx.t('birthdayOf', { name: entry.title, age: entry.age ?? 0 });
  return entry.title;
}

function entryIcon(entry: AgendaEntry): IconName | null {
  if (entry.source === 'birthday') return 'birthday';
  if (entry.source === 'match') return 'match';
  if (entry.source === 'calendar') return null;
  // Los genéricos no dicen nada y en una hoja estrecha cuestan una línea.
  return entry.category === 'event' || entry.category === 'other' ? null : entry.category;
}

export function entryTime(ctx: RenderContext, entry: AgendaEntry): string {
  if (entry.source === 'match' && entry.match?.postponed) return ctx.t('postponed');
  if (entry.source === 'match' && entry.match?.timeTbc) return ctx.t('timeTbc');
  if (entry.allDay || !entry.start) return ctx.t('allDay');
  return formatTime(ctx.locale, entry.start);
}

function eventRow(ctx: RenderContext, entry: AgendaEntry, members: Map<string, MemberView>, week: number): Raw {
  const colors = entry.memberIds.map((id) => members.get(id)?.color).filter((c): c is string => Boolean(c));
  const list = colors.length > 0 ? colors : [entry.color];
  const name = entryIcon(entry);
  const allDay = entry.allDay || !entry.start;
  // «Todo el día» a secas; un partido aplazado o sin hora tiene que seguir diciéndolo.
  const plainAllDay = allDay && !(entry.source === 'match' && (entry.match?.postponed || entry.match?.timeTbc));
  return html`<li class="ev${allDay ? ' ev-allday' : ''}${name ? ' has-icon' : ''}${entry.removable ? ' is-removable' : ''}" style="background:${tint(list[0]!, 0.15)}">
<span class="ev-time">${list.map((c) => html`<i class="dot" style="background:${safeColor(c)}"></i>`)}<span class="ev-when${plainAllDay ? ' is-allday' : ''}">${entryTime(ctx, entry)}</span>${name ? icon(name) : ''}</span>
<span class="ev-title">${entryTitle(ctx, entry)}</span>${
    entry.location ? html`<span class="ev-where">${entry.location}</span>` : ''
  }${
    entry.removable
      ? html`<form method="post" action="${actionUrl(ctx.token)}" data-kiosk="event.delete" data-confirm="${ctx.t('confirmDeleteEvent')}" class="ev-del">
<input type="hidden" name="action" value="event.delete">
<input type="hidden" name="id" value="${entry.sourceId}">
<input type="hidden" name="w" value="${week}">
<button type="submit" class="del" aria-label="${ctx.t('delete')}">${icon('close')}</button>
</form>`
      : ''
  }
</li>`;
}

function dayPage(
  ctx: RenderContext,
  day: { day: string; entries: AgendaEntry[] },
  index: number,
  today: string,
  members: Map<string, MemberView>,
  week: number,
): Raw {
  const { t, locale } = ctx;
  const state = `${day.day === today ? ' is-today' : ''}${day.day < today ? ' is-past' : ''}${index === 6 ? ' is-sunday' : ''}`;
  return html`<article class="page${state}" data-day="${day.day}">
<h2><span class="page-weekday">${capitalize(formatDay(locale, day.day, { weekday: 'long' }))}</span> <span class="page-number">${formatDay(locale, day.day, { day: 'numeric' })}</span></h2>
<div class="page-body">${
    day.entries.length === 0
      ? html`<p class="free">${t('free')}</p>`
      : html`<ul>${day.entries.map((e) => eventRow(ctx, e, members, week))}</ul>`
  }</div>
</article>`;
}

function weekLink(ctx: RenderContext, week: number, label: string, content: Raw | string, className: string): Raw {
  const disabled = week < WEEK_MIN || week > WEEK_MAX;
  return disabled
    ? html`<span class="btn ${className} is-off" aria-hidden="true">${content}</span>`
    : html`<a class="btn ${className}" href="${baseUrl(ctx.token)}?s=calendar&amp;w=${week}" data-week="${week}" aria-label="${label}">${content}</a>`;
}

function nextMatches(ctx: RenderContext, calendar: CalendarView): Raw | string {
  if (calendar.nextMatches.length === 0) return '';
  return html`<footer class="next">${calendar.nextMatches.map(
    (m) => html`<p class="next-match">${icon('match')}<b>${capitalize(formatDay(ctx.locale, m.day, { weekday: 'short', day: 'numeric' }))} · ${entryTime(ctx, m)}</b> <span>${m.title}</span></p>`,
  )}</footer>`;
}

export function renderCalendar(ctx: RenderContext, data: KioskData): Raw {
  const { t, locale, token } = ctx;
  const members = new Map(data.members.map((m) => [m.id, m]));
  const weather = data.weather.ok ? data.weather.value : null;
  const home = data.home.ok ? data.home.value : null;
  const calendar = data.calendar.ok ? data.calendar.value : null;
  const week = calendar?.week ?? 0;
  const days = calendar?.days ?? [];
  const columns = days.map((d) => (d.day === data.today ? TODAY_WIDTH : '1fr')).join(' ');
  return html`<header class="bar">
<h1>${calendar ? formatRange(locale, days[0]!.day, days[6]!.day) : t('calendar')}</h1>
<div class="bar-tools">
${weekLink(ctx, week - 1, t('prevWeek'), icon('prev'), 'sq')}
${weekLink(ctx, 0, t('thisWeek'), t('today'), `today-btn${week === 0 ? ' is-current' : ''}`)}
${weekLink(ctx, week + 1, t('nextWeek'), icon('next'), 'sq')}
<form method="post" action="${actionUrl(token)}" data-kiosk="calendar.refresh">
<input type="hidden" name="action" value="calendar.refresh">
<input type="hidden" name="w" value="${week}">
<button type="submit" class="btn sq refresh" aria-label="${t('refresh')}">${icon('refresh')}</button>
</form>
${calendar ? html`<label for="add-event" class="btn sq primary" aria-label="${t('addEvent')}">${icon('plus')}</label>` : ''}
</div>
<div class="bar-now">
<b data-clock>${formatTime(locale, data.now)}</b>
<span>${weather ? `${weather.temperature}°` : ''}${weather && home ? ' · ' : ''}${home ? html`${icon('home')}${formatNumber(locale, home.average)}°` : ''}</span>
</div>
</header>
${
    calendar
      ? html`<div class="week" style="grid-template-columns:${columns}">${days.map((d, i) => dayPage(ctx, d, i, data.today, members, week))}</div>
${nextMatches(ctx, calendar)}
${eventSheet(ctx, days.map((d) => d.day), data.today, week, data.members)}`
      : html`<p class="empty">${t('unavailable')}</p>`
  }`;
}
