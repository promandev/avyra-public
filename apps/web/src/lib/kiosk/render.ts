/**
 * HTML del kiosco. Puro: recibe los datos ya cargados, el traductor y el secreto
 * (para las URL) y devuelve el salvapantallas y las secciones.
 */

import { html, type Raw } from './html.ts';
import { renderCalendar } from './render/calendar.ts';
import { renderChallenges } from './render/challenges.ts';
import type { RenderContext } from './render/common.ts';
import { renderNav } from './render/nav.ts';
import { renderNotes } from './render/notes.ts';
import { renderSaver } from './render/saver.ts';
import { renderShopping } from './render/shopping.ts';
import { renderTasks } from './render/tasks.ts';
import { renderWeather } from './render/weather.ts';
import { SECTIONS, type Section } from './sections.ts';
import type { KioskData } from './view.ts';

export type { RenderContext, Translate } from './render/common.ts';

const VIEWS: Record<Section, (ctx: RenderContext, data: KioskData) => Raw> = {
  calendar: renderCalendar,
  challenges: renderChallenges,
  tasks: renderTasks,
  shopping: renderShopping,
  notes: renderNotes,
  weather: renderWeather,
};

export interface KioskMarkup {
  /** Fuera de la zona que se refresca, para que la animación no vuelva a empezar. */
  saver: Raw;
  root: Raw;
}

export function renderKiosk(ctx: RenderContext, data: KioskData): KioskMarkup {
  return {
    saver: renderSaver(ctx, data),
    root: html`${renderNav(ctx, data.section)}
<main>${SECTIONS.map(
      (s) => html`<section class="view view-${s}${s === data.section ? ' on' : ''}" data-view="${s}">${VIEWS[s](ctx, data)}</section>`,
    )}</main>`,
  };
}
