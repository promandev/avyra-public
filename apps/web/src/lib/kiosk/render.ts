/**
 * HTML de las vistas Hoy y Semana. Puro: recibe los datos ya cargados, el
 * traductor y el secreto (para las URL de los formularios) y devuelve plantillas.
 */

import { CATEGORY_EMOJI, NOTE_COLORS, NOTE_MAX_LENGTH, type AgendaEntry } from '../family-types.ts';
import { HOME_TIME_ZONE } from '../madrid-time.ts';
import type { TaskGroup } from '../family-tasks-logic.ts';
import { SHOPPING_ITEM_MAX } from './action-input.ts';
import { html, safeColor, type Raw } from './html.ts';
import type { Panel } from './panel.ts';

export type Translate = (key: string, values?: Record<string, string | number>) => string;

export interface RenderContext {
  t: Translate;
  /** Etiqueta BCP 47 para `Intl` (es-ES, en-GB, fr-FR). */
  locale: string;
  token: string;
}

export interface MemberView {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
}

export interface NoteView {
  id: string;
  body: string;
  color: string;
  pinned: boolean;
  authorName: string;
}

export interface WeatherView {
  emoji: string;
  temperature: number;
  max: number | null;
  min: number | null;
}

export interface ShoppingView {
  listId: string;
  listName: string;
  items: { uid: string; summary: string; done: boolean }[];
}

export interface HoyData {
  now: Date;
  today: string;
  tomorrow: string;
  members: MemberView[];
  weather: Panel<WeatherView | null>;
  agenda: Panel<AgendaEntry[]>;
  tasks: Panel<TaskGroup[]>;
  notes: Panel<NoteView[]>;
  shopping: Panel<ShoppingView | null>;
  matches: Panel<AgendaEntry[]>;
}

export interface WeekData {
  now: Date;
  today: string;
  members: MemberView[];
  weather: Panel<WeatherView | null>;
  days: Panel<{ day: string; entries: AgendaEntry[] }[]>;
}

const NOTES_SHOWN = 6;
const SHOPPING_PENDING_SHOWN = 14;
const SHOPPING_DONE_SHOWN = 4;

function fmt(locale: string, options: Intl.DateTimeFormatOptions, date: Date): string {
  return new Intl.DateTimeFormat(locale, { timeZone: HOME_TIME_ZONE, ...options }).format(date);
}

export function formatTime(locale: string, date: Date): string {
  return fmt(locale, { hour: '2-digit', minute: '2-digit', hour12: false }, date);
}

/** 'YYYY-MM-DD' a un instante de mediodía UTC, que es el mismo día en Madrid. */
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

export function formatDay(locale: string, day: string, options: Intl.DateTimeFormatOptions): string {
  return fmt(locale, options, noon(day));
}

const actionUrl = (token: string) => `/kiosk/${token}/actions`;

function header(ctx: RenderContext, now: Date, weather: Panel<WeatherView | null>, view: 'today' | 'week'): Raw {
  const { t, locale, token } = ctx;
  const w = weather.ok ? weather.value : null;
  return html`<header class="top">
<div class="clock" data-clock>${formatTime(locale, now)}</div>
<div class="date" data-date>${fmt(locale, { weekday: 'long', day: 'numeric', month: 'long' }, now)}</div>
<div class="weather">${
    !weather.ok
      ? html`<span class="muted">${t('unavailable')}</span>`
      : w
        ? html`<span class="w-emoji">${w.emoji}</span><span class="w-temp">${w.temperature}°</span>${
            w.max != null && w.min != null ? html`<span class="w-range">${w.max}° / ${w.min}°</span>` : ''
          }`
        : ''
  }</div>
<nav class="views">
<a href="/kiosk/${token}" class="${view === 'today' ? 'on' : ''}">${t('viewToday')}</a>
<a href="/kiosk/${token}/week" class="${view === 'week' ? 'on' : ''}">${t('viewWeek')}</a>
</nav>
</header>`;
}

/** Puntos de color de las personas de una línea; sin personas, el color de la línea. */
function dots(entry: AgendaEntry, members: Map<string, MemberView>): Raw {
  const colors = entry.memberIds.map((id) => members.get(id)?.color).filter((c): c is string => Boolean(c));
  const list = colors.length > 0 ? colors : [entry.color];
  return html`<span class="dots">${list.map((c) => html`<i style="background:${safeColor(c)}"></i>`)}</span>`;
}

export function entryTitle(ctx: RenderContext, entry: AgendaEntry): string {
  if (entry.source === 'birthday') return ctx.t('birthdayOf', { name: entry.title, age: entry.age ?? 0 });
  return entry.title;
}

function entryIcon(entry: AgendaEntry): string {
  if (entry.source === 'birthday') return '🎂';
  if (entry.source === 'match') return '⚽';
  if (entry.source === 'calendar') return '📅';
  return CATEGORY_EMOJI[entry.category ?? 'other'];
}

function entryTime(ctx: RenderContext, entry: AgendaEntry): string {
  if (entry.source === 'match' && entry.match?.postponed) return ctx.t('postponed');
  if (entry.source === 'match' && entry.match?.timeTbc) return ctx.t('timeTbc');
  if (entry.allDay || !entry.start) return ctx.t('allDay');
  return formatTime(ctx.locale, entry.start);
}

function entryRow(ctx: RenderContext, entry: AgendaEntry, members: Map<string, MemberView>): Raw {
  return html`<li class="entry entry-${entry.source}">
<span class="when">${entryTime(ctx, entry)}</span>
<span class="what">${dots(entry, members)}<span class="icon">${entryIcon(entry)}</span> ${entryTitle(ctx, entry)}${
    entry.location ? html`<span class="where">${entry.location}</span>` : ''
  }</span>
</li>`;
}

function agendaPanel(
  ctx: RenderContext,
  title: string,
  agenda: Panel<AgendaEntry[]>,
  day: string,
  members: Map<string, MemberView>,
  extra = '',
): Raw {
  const entries = agenda.ok ? agenda.value.filter((e) => e.day === day) : [];
  return html`<div class="panel agenda${extra}">
<h2>${title}</h2>
${
  !agenda.ok
    ? html`<p class="muted">${ctx.t('unavailable')}</p>`
    : entries.length === 0
      ? html`<p class="muted">${ctx.t('nothing')}</p>`
      : html`<ul>${entries.map((e) => entryRow(ctx, e, members))}</ul>`
}
</div>`;
}

function tasksPanel(ctx: RenderContext, tasks: Panel<TaskGroup[]>, members: Map<string, MemberView>): Raw {
  const { t, token } = ctx;
  return html`<div class="panel tasks">
<h2>${t('tasks')}</h2>
${
  !tasks.ok
    ? html`<p class="muted">${t('unavailable')}</p>`
    : tasks.value.length === 0
      ? html`<p class="muted">${t('noTasks')}</p>`
      : tasks.value.map((group) => {
          const m = group.memberId ? members.get(group.memberId) : undefined;
          return html`<div class="group">
<h3>${m ? html`<i class="dot" style="background:${safeColor(m.color)}"></i>${m.emoji ?? ''} ${m.name}` : t('anyone')}</h3>
${group.items.map(
  (it) => html`<form method="post" action="${actionUrl(token)}" data-kiosk="task.toggle">
<input type="hidden" name="action" value="task.toggle">
<input type="hidden" name="id" value="${it.task.id}">
<input type="hidden" name="done" value="${it.done ? '0' : '1'}">
<button type="submit" class="check${it.done ? ' done' : ''}" aria-pressed="${it.done ? 'true' : 'false'}">
<span class="box"></span><span class="label">${it.task.emoji ? html`${it.task.emoji} ` : ''}${it.task.title}</span>${
    it.overdue ? html`<span class="badge">${t('overdue')}</span>` : ''
  }
</button>
</form>`,
)}
</div>`;
        })
}
</div>`;
}

function notesPanel(ctx: RenderContext, notes: Panel<NoteView[]>): Raw {
  const { t, token } = ctx;
  return html`<div class="panel notes">
<h2>${t('notes')}</h2>
<form method="post" action="${actionUrl(token)}" data-kiosk="note.add" class="add">
<input type="hidden" name="action" value="note.add">
<div class="row">
<input type="text" name="body" maxlength="${NOTE_MAX_LENGTH}" required autocomplete="off" placeholder="${t('notePlaceholder')}">
<button type="submit">${t('add')}</button>
</div>
<div class="swatches">${NOTE_COLORS.map(
    (c, i) => html`<label class="swatch c-${c}"><input type="radio" name="color" value="${c}"${i === 0 ? ' checked' : ''}><span></span></label>`,
  )}</div>
</form>
${
  !notes.ok
    ? html`<p class="muted">${t('unavailable')}</p>`
    : notes.value.length === 0
      ? html`<p class="muted">${t('noNotes')}</p>`
      : html`<ul>${notes.value.slice(0, NOTES_SHOWN).map(
          (n) => html`<li class="note c-${n.color}">
<div class="note-body">${n.pinned ? '📌 ' : ''}${n.body}<span class="author">${n.authorName}</span></div>
<form method="post" action="${actionUrl(token)}" data-kiosk="note.delete" data-confirm="${t('confirmDelete')}">
<input type="hidden" name="action" value="note.delete">
<input type="hidden" name="id" value="${n.id}">
<button type="submit" class="del" aria-label="${t('delete')}">×</button>
</form>
</li>`,
        )}</ul>`
}
</div>`;
}

function shoppingPanel(ctx: RenderContext, shopping: Panel<ShoppingView | null>): Raw {
  const { t, token } = ctx;
  if (!shopping.ok || !shopping.value) {
    return html`<div class="panel shopping"><h2>${t('shopping')}</h2><p class="muted">${
      shopping.ok ? t('noLists') : t('unavailable')
    }</p></div>`;
  }
  const { listId, listName, items } = shopping.value;
  const shown = [
    ...items.filter((i) => !i.done).slice(0, SHOPPING_PENDING_SHOWN),
    ...items.filter((i) => i.done).slice(0, SHOPPING_DONE_SHOWN),
  ];
  return html`<div class="panel shopping">
<h2>${listName}</h2>
<form method="post" action="${actionUrl(token)}" data-kiosk="shopping.add" class="add">
<input type="hidden" name="action" value="shopping.add">
<input type="hidden" name="list" value="${listId}">
<div class="row">
<input type="text" name="item" maxlength="${SHOPPING_ITEM_MAX}" required autocomplete="off" placeholder="${t('itemPlaceholder')}">
<button type="submit">${t('add')}</button>
</div>
</form>
${
  shown.length === 0
    ? html`<p class="muted">${t('noItems')}</p>`
    : shown.map(
        (i) => html`<form method="post" action="${actionUrl(token)}" data-kiosk="shopping.toggle">
<input type="hidden" name="action" value="shopping.toggle">
<input type="hidden" name="list" value="${listId}">
<input type="hidden" name="uid" value="${i.uid}">
<input type="hidden" name="done" value="${i.done ? '0' : '1'}">
<button type="submit" class="check${i.done ? ' done' : ''}" aria-pressed="${i.done ? 'true' : 'false'}"><span class="box"></span><span class="label">${i.summary}</span></button>
</form>`,
      )
}
</div>`;
}

function matchesPanel(ctx: RenderContext, matches: Panel<AgendaEntry[]>): Raw {
  const { t, locale } = ctx;
  return html`<div class="panel matches">
<h2>${t('matches')}</h2>
${
  !matches.ok
    ? html`<p class="muted">${t('unavailable')}</p>`
    : matches.value.length === 0
      ? html`<p class="muted">${t('noMatches')}</p>`
      : html`<ul>${matches.value.map(
          (e) => html`<li class="match">
<span class="when">${formatDay(locale, e.day, { weekday: 'short', day: 'numeric', month: 'short' })} · ${entryTime(ctx, e)}</span>
<span class="what"><span class="dots"><i style="background:${safeColor(e.color)}"></i></span>${e.title}</span>
${e.match ? html`<span class="where">${e.match.competition}</span>` : ''}
</li>`,
        )}</ul>`
}
</div>`;
}

export function renderHoy(ctx: RenderContext, data: HoyData): Raw {
  const members = new Map(data.members.map((m) => [m.id, m]));
  return html`${header(ctx, data.now, data.weather, 'today')}
<main class="cols">
<section class="col">
${agendaPanel(ctx, ctx.t('today'), data.agenda, data.today, members)}
${agendaPanel(ctx, ctx.t('tomorrow'), data.agenda, data.tomorrow, members, ' tomorrow')}
</section>
<section class="col">
${tasksPanel(ctx, data.tasks, members)}
${notesPanel(ctx, data.notes)}
</section>
<section class="col">
${shoppingPanel(ctx, data.shopping)}
${matchesPanel(ctx, data.matches)}
</section>
</main>`;
}

export function renderWeek(ctx: RenderContext, data: WeekData): Raw {
  const members = new Map(data.members.map((m) => [m.id, m]));
  return html`${header(ctx, data.now, data.weather, 'week')}
<main class="week">
${
  !data.days.ok
    ? html`<p class="muted">${ctx.t('unavailable')}</p>`
    : data.days.value.map(
        ({ day, entries }) => html`<section class="day${day === data.today ? ' is-today' : ''}">
<h2>${formatDay(ctx.locale, day, { weekday: 'short', day: 'numeric' })}</h2>
${entries.length === 0 ? html`<p class="muted">–</p>` : html`<ul>${entries.map((e) => entryRow(ctx, e, members))}</ul>`}
</section>`,
      )
}
</main>`;
}
