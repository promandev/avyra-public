import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MailAuthError } from './check.ts';
import { openGmail, type ImapClient } from './imap.ts';
import { findPart, htmlToText } from './text.ts';

const account = { address: 'me@example.com', password: 'secret' };

function fakeClient(overrides: Partial<Record<keyof ImapClient, unknown>> = {}) {
  const used: string[] = [];
  const opened: unknown[] = [];
  const parts: Record<string, string> = { '1': 'x', '2': '<p>Hola,</p><p>seguimos con otros candidatos &amp; gracias</p>' };
  const methods: Record<string, unknown> = {
    on: () => undefined,
    connect: async () => undefined,
    list: async () => [
      { path: 'INBOX' },
      { path: '[Gmail]/Todos', specialUse: '\\All' },
      { path: '[Gmail]/Spam', specialUse: '\\Junk' },
    ],
    mailboxOpen: async (path: string, options: unknown) => void opened.push([path, options]),
    search: async () => [7],
    fetchAll: async () => [
      {
        uid: 7,
        threadId: '99',
        internalDate: new Date('2026-05-19T10:00:00Z'),
        envelope: { subject: 'Hi', messageId: `<${opened.length}@x>`, from: [{ name: 'Ana', address: 'ana@example.org' }] },
        bodyStructure: { type: 'multipart/alternative', childNodes: [{ part: '1', type: 'text/plain' }, { part: '2', type: 'text/html' }] },
      },
    ],
    download: async (_: string, part: string) => ({ content: (async function* () { yield Buffer.from(parts[part] ?? ''); })() }),
    logout: async () => undefined,
    close: () => undefined,
    ...overrides,
  };
  const client = new Proxy(methods, {
    get(target, name) {
      if (typeof name === 'string') used.push(name);
      if (!(name in target)) throw new Error(`Unexpected call: ${String(name)}`);
      return target[name as string];
    },
  }) as unknown as ImapClient;
  return { client, used, opened };
}

test('it reads all mail and spam, only with read commands on read-only folders', async () => {
  const f = fakeClient();
  const box = await openGmail(account, () => f.client);
  const mails = await box.list('2026-05-13');
  assert.equal(mails.length, 2);
  assert.match(await box.text(mails[0]!), /seguimos con otros candidatos & gracias/);
  await box.close();
  assert.deepEqual(f.opened.slice(0, 2), [
    ['[Gmail]/Todos', { readOnly: true }],
    ['[Gmail]/Spam', { readOnly: true }],
  ]);
  assert.ok(f.opened.every((o) => (o as [string, { readOnly: boolean }])[1].readOnly));
  assert.deepEqual(
    [...new Set(f.used)].sort(),
    ['connect', 'download', 'fetchAll', 'list', 'logout', 'mailboxOpen', 'on', 'search'],
  );
});

test('identifiers are kept only as hashes', async () => {
  const [mail] = await (await openGmail(account, () => fakeClient().client)).list('2026-05-13');
  assert.match(mail!.hash, /^[0-9a-f]{64}$/);
  assert.match(mail!.threadHash!, /^[0-9a-f]{64}$/);
});

test('a rejected password is told apart from a passing failure', async () => {
  const failing = (props: object) =>
    openGmail(account, () => fakeClient({ connect: async () => { throw Object.assign(new Error('x'), props); } }).client);
  await assert.rejects(failing({ authenticationFailed: true, serverResponseCode: 'AUTHENTICATIONFAILED' }), MailAuthError);
  await assert.rejects(failing({ authenticationFailed: true, serverResponseCode: 'UNAVAILABLE' }), (e) => !(e instanceof MailAuthError));
  await assert.rejects(failing({ code: 'ECONNRESET' }), (e) => !(e instanceof MailAuthError));
});

test('text parts skip attachments and html loses styles and tags', () => {
  const tree = {
    type: 'multipart/mixed',
    childNodes: [
      { part: '1', type: 'text/plain', disposition: 'attachment' },
      { part: '2', type: 'multipart/alternative', childNodes: [{ part: '2.1', type: 'text/plain' }] },
    ],
  };
  assert.equal(findPart(tree, 'text/plain'), '2.1');
  assert.equal(findPart({ type: 'text/plain' }, 'text/plain'), '1');
  assert.equal(htmlToText('<style>p{}</style><p>A&nbsp;&#233;</p><script>x()</script>B<br>C'), 'A é\nB\nC');
});
