/**
 * Bookmarklet "Enviar a Avyra": en una oferta de LinkedIn que el dueño ya tiene
 * abierta, lee puesto, empresa, ubicación, descripción y URL de esa página (los
 * mismos selectores que `bookmarklet/capture.js` del kit local) y abre la
 * pestaña Generar con todo relleno. Los datos viajan en el fragmento de la URL,
 * que no llega a ningún servidor, y la página lo borra al leerlo. No lleva
 * token ni empieza nada: el dueño revisa y pulsa Generar.
 *
 * Lógica pura: la usa la página y la prueban los tests.
 */

export const BOOKMARKLET_MAX_TEXT = 30_000;

export interface BookmarkletPayload {
  title: string;
  company: string;
  location: string;
  description: string;
  url: string;
}

/** Código del bookmarklet para esta instalación (`origin` = `window.location.origin`). */
export function buildBookmarklet(origin: string, notFoundMessage: string): string {
  const target = `${origin.replace(/\/$/, '')}/dashboard/cv?tab=new`;
  const body = `(function(){
function t(s){for(var i=0;i<s.length;i++){var e=document.querySelector(s[i]);if(e&&e.innerText&&e.innerText.trim())return e.innerText.trim();}return '';}
var d={
title:t(['.job-details-jobs-unified-top-card__job-title h1','.jobs-unified-top-card__job-title','h1.t-24']),
company:t(['.job-details-jobs-unified-top-card__company-name a','.job-details-jobs-unified-top-card__company-name','.jobs-unified-top-card__company-name']),
location:t(['.job-details-jobs-unified-top-card__primary-description-container .tvm__text','.jobs-unified-top-card__bullet']),
description:t(['.jobs-description__content','.jobs-box__html-content','#job-details']).slice(0,${BOOKMARKLET_MAX_TEXT}),
url:location.href.split('?')[0]
};
if(!d.title&&!d.description){var b=document.createElement('div');b.textContent=${JSON.stringify(notFoundMessage)};b.style.cssText='position:fixed;top:16px;right:16px;z-index:2147483647;padding:10px 16px;border-radius:8px;font:14px system-ui;color:#fff;background:#B91C1C;box-shadow:0 2px 8px rgba(0,0,0,.3)';document.body.appendChild(b);setTimeout(function(){b.remove();},4000);return;}
var j=JSON.stringify(d),u=new TextEncoder().encode(j),s='';for(var k=0;k<u.length;k++)s+=String.fromCharCode(u[k]);
var p=btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
window.open(${JSON.stringify(target)}+'#p='+p,'_blank');
})();`;
  return `javascript:${encodeURIComponent(body.replace(/\n/g, ''))}`;
}

/** Lee el fragmento `#p=…` que deja el bookmarklet. Devuelve null si no hay o no se entiende. */
export function decodeBookmarkletPayload(hash: string): BookmarkletPayload | null {
  const match = /(?:^#|&)p=([A-Za-z0-9_-]+)/.exec(hash);
  if (!match?.[1]) return null;
  try {
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const payload = {
      title: str(data.title, 200),
      company: str(data.company, 200),
      location: str(data.location, 200),
      description: str(data.description, BOOKMARKLET_MAX_TEXT),
      url: /^https?:\/\//i.test(str(data.url, 2000)) ? str(data.url, 2000) : '',
    };
    return payload.title || payload.description ? payload : null;
  } catch {
    return null;
  }
}
