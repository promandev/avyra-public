import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, html, kioskHeaders, raw, renderPage, safeColor } from './html.ts';

test('escapa <, &, comillas; los emojis pasan intactos', () => {
  assert.equal(escapeHtml(`<script>alert("x")</script> & 'y'`), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  assert.equal(escapeHtml('🦷 Leo 🎂'), '🦷 Leo 🎂');
});

test('html escapa todo lo interpolado, también dentro de atributos', () => {
  const evil = `"><img src=x onerror=alert(1)>`;
  const out = html`<a href="/x" title="${evil}">${evil}</a>`.value;
  assert.equal(out, `<a href="/x" title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">&quot;&gt;&lt;img src=x onerror=alert(1)&gt;</a>`);
  assert.ok(!out.includes('<img'));
});

test('raw y las plantillas anidadas no se escapan dos veces', () => {
  assert.equal(html`<p>${html`<b>${'a & b'}</b>`}</p>`.value, '<p><b>a &amp; b</b></p>');
  assert.equal(html`<p>${raw('<i>ok</i>')}</p>`.value, '<p><i>ok</i></p>');
});

test('listas, null, false y números', () => {
  assert.equal(html`<ul>${['<a>', 'b'].map((x) => html`<li>${x}</li>`)}</ul>`.value, '<ul><li>&lt;a&gt;</li><li>b</li></ul>');
  assert.equal(html`[${null}|${undefined}|${false}|${0}|${5}]`.value, '[|||0|5]');
});

test('safeColor sólo deja pasar #RRGGBB', () => {
  assert.equal(safeColor('#0091ff'), '#0091ff');
  assert.equal(safeColor('red; background:url(x)'), '#8B8D98');
  assert.equal(safeColor('#12345'), '#8B8D98');
  assert.equal(safeColor(null, '#000000'), '#000000');
});

test('la página lleva las metas de iOS, el icono, la versión y ningún script en línea', () => {
  const page = renderPage({
    lang: 'es', title: 'Casa <1>', bodyClass: 'night', version: '0.15.5', content: html`<p>hola</p>`,
    offlineText: 'Sin conexión', errorText: 'No se pudo', savedText: 'Guardado', data: { locale: 'es', 'x-bad key!': 'v"1' },
    reloadUrl: '/kiosk/abc', overlay: html`<a id="kiosk-saver"></a>`,
  });
  assert.match(page, /^<!DOCTYPE html>/);
  assert.match(page, /apple-mobile-web-app-capable" content="yes"/);
  assert.match(page, /href="\/icons\/apple-touch-icon\.png"/);
  assert.match(page, /kiosk\.css\?v=0\.15\.5/);
  assert.match(page, /<script src="\/kiosk-assets\/kiosk\.js\?v=0\.15\.5" defer><\/script>/);
  assert.match(page, /<noscript><meta http-equiv="refresh" content="300; url=\/kiosk\/abc"><\/noscript>/);
  // El salvapantallas queda fuera de lo que se refresca.
  assert.match(page, /<a id="kiosk-saver"><\/a>\n<div id="kiosk-offline"[^\n]*\n<div id="kiosk-error"[^\n]*\n<div id="kiosk-saved"[^\n]*\n<div id="kiosk-root">/);
  assert.match(page, /<body class="night" data-locale="es" data-x-badkey="v&quot;1">/);
  assert.match(page, /<title>Casa &lt;1&gt;<\/title>/);
  assert.equal((page.match(/<script/g) ?? []).length, 1);
});

test('cabeceras del kiosco: no-store, sin referrer, noindex y CSP propia', () => {
  const h = kioskHeaders({ production: false, contentType: 'text/html; charset=utf-8' });
  assert.equal(h.get('cache-control'), 'no-store');
  assert.equal(h.get('referrer-policy'), 'no-referrer');
  assert.match(h.get('x-robots-tag')!, /noindex/);
  const csp = h.get('content-security-policy')!;
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /font-src 'self'(;|$)/);
  assert.ok(!csp.includes('strict-dynamic') && !csp.includes('nonce'));
  assert.ok(!csp.includes('upgrade-insecure-requests'), 'en dev no se sube a https');
  assert.match(kioskHeaders({ production: true, contentType: 'x' }).get('content-security-policy')!, /upgrade-insecure-requests/);
});
