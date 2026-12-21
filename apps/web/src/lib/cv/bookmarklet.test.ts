import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

import { buildBookmarklet, decodeBookmarkletPayload } from './bookmarklet.ts';

/** Ejecuta el bookmarklet sobre una página falsa con los selectores dados. */
function runOn(elements: Record<string, string>, href = 'https://www.linkedin.com/jobs/view/123/?trk=x') {
  const opened: string[] = [];
  const appended: { textContent: string }[] = [];
  const document = {
    querySelector: (sel: string) => (sel in elements ? { innerText: elements[sel] } : null),
    createElement: () => ({ textContent: '', style: {}, remove() {} }),
    body: { appendChild: (el: { textContent: string }) => appended.push(el) },
  };
  const context = {
    document,
    location: { href },
    window: { open: (url: string) => opened.push(url) },
    btoa,
    TextEncoder,
    setTimeout: () => 0,
  };
  const code = decodeURIComponent(buildBookmarklet('https://avyra.test', 'No posting here').slice('javascript:'.length));
  vm.runInNewContext(code, context);
  return { opened, appended };
}

test('the bookmarklet opens the generate tab with the posting in the fragment', () => {
  const { opened } = runOn({
    '.job-details-jobs-unified-top-card__job-title h1': 'Ingeniera Sénior',
    '.job-details-jobs-unified-top-card__company-name a': 'Contoso & Co',
    '.jobs-unified-top-card__bullet': 'València (híbrido)',
    '#job-details': 'Buscamos a alguien con React. '.repeat(20),
  });
  assert.equal(opened.length, 1);
  const url = new URL(opened[0]!);
  assert.equal(url.origin + url.pathname + url.search, 'https://avyra.test/dashboard/cv?tab=new');
  const payload = decodeBookmarkletPayload(url.hash);
  assert.ok(payload);
  assert.equal(payload.title, 'Ingeniera Sénior');
  assert.equal(payload.company, 'Contoso & Co');
  assert.equal(payload.location, 'València (híbrido)');
  assert.equal(payload.url, 'https://www.linkedin.com/jobs/view/123/');
  assert.match(payload.description, /^Buscamos a alguien con React\./);
});

test('on a page without a posting it shows a message and opens nothing', () => {
  const { opened, appended } = runOn({});
  assert.equal(opened.length, 0);
  assert.equal(appended[0]?.textContent, 'No posting here');
});

test('the code carries no token and points only to the given origin', () => {
  const code = decodeURIComponent(buildBookmarklet('https://avyra.test/', 'x'));
  assert.ok(!/avcv_|Bearer|cookie/i.test(code));
  assert.equal(code.match(/https:\/\/[^'"]+/g)?.filter((u) => !u.startsWith('https://avyra.test/dashboard/cv')).length ?? 0, 0);
});

test('a broken or empty fragment is ignored', () => {
  assert.equal(decodeBookmarkletPayload(''), null);
  assert.equal(decodeBookmarkletPayload('#p=%%%'), null);
  assert.equal(decodeBookmarkletPayload('#p=bm90IGpzb24'), null);
  const empty = Buffer.from(JSON.stringify({ title: '', description: '' })).toString('base64url');
  assert.equal(decodeBookmarkletPayload(`#p=${empty}`), null);
});

test('a javascript: URL in the payload is dropped', () => {
  const evil = Buffer.from(JSON.stringify({ title: 'x', description: 'y', url: 'javascript:alert(1)' })).toString('base64url');
  assert.equal(decodeBookmarkletPayload(`#p=${evil}`)?.url, '');
});
