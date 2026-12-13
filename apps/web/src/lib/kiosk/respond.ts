import 'server-only';

import { createTranslator } from 'next-intl';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import fr from '../../../messages/fr.json';
import type { KioskPrincipal } from '../kiosk-auth';
import { madridHour } from '../madrid-time';
import { APP_VERSION } from '../version';
import { kioskHeaders, renderPage } from './html';
import { renderKiosk, type RenderContext, type Translate } from './render';
import type { Section } from './sections';
import type { KioskData } from './view';

const MESSAGES = { es: es.kiosk, en: en.kiosk, fr: fr.kiosk };
const BCP47 = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR' } as const;

const production = () => process.env.NODE_ENV === 'production';

export function kioskContext(kiosk: KioskPrincipal, token: string): RenderContext {
  const translator = createTranslator({ locale: kiosk.locale, messages: { kiosk: MESSAGES[kiosk.locale] }, namespace: 'kiosk' });
  const t: Translate = (key, values) => translator(key as Parameters<typeof translator>[0], values);
  return { t, locale: BCP47[kiosk.locale], token };
}

/** De 22:00 a 07:00 (hora de Madrid) la pantalla arranca ya en modo noche. */
export function isNight(now: Date): boolean {
  const h = madridHour(now);
  return h >= 22 || h < 7;
}

export function pageResponse(ctx: RenderContext, lang: string, data: KioskData, week: number): Response {
  const markup = renderKiosk(ctx, data);
  const screen = data.screen;
  const body = renderPage({
    lang,
    title: ctx.t('title'),
    bodyClass: [isNight(data.now) ? 'night' : '', data.saver ? 'saving' : ''].filter(Boolean).join(' '),
    version: APP_VERSION,
    content: markup.root,
    overlay: markup.saver,
    reloadUrl: `/kiosk/${ctx.token}`,
    offlineText: ctx.t('offline'),
    errorText: ctx.t('actionError'),
    savedText: ctx.t('saved'),
    data: {
      locale: ctx.locale,
      section: data.section,
      week: String(week),
      ...(screen
        ? {
            away: screen.away ? '1' : '0',
            override: screen.override,
            'off-start': String(screen.offStart),
            'off-end': String(screen.offEnd),
          }
        : {}),
    },
  });
  return new Response(body, {
    headers: kioskHeaders({ production: production(), contentType: 'text/html; charset=utf-8' }),
  });
}

/** Un secreto desconocido o revocado no dice nada más: ni de qué hogar ni por qué. */
export function kioskNotFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: kioskHeaders({ production: production(), contentType: 'text/plain; charset=utf-8' }),
  });
}

export function kioskJson(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: kioskHeaders({ production: production(), contentType: 'application/json; charset=utf-8' }),
  });
}

/** Sin JavaScript: de vuelta a la sección. La ruta va relativa porque detrás del túnel el host interno no vale. */
export function kioskRedirect(token: string, section: Section, week = 0): Response {
  const headers = kioskHeaders({ production: production(), contentType: 'text/plain; charset=utf-8' });
  headers.set('Location', `/kiosk/${token}?s=${section}${week ? `&w=${week}` : ''}`);
  return new Response(null, { status: 303, headers });
}
