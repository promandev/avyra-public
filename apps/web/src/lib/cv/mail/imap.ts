/**
 * Buzón de Gmail por IMAP, sólo de lectura: las carpetas se abren con EXAMINE y
 * el texto se pide con PEEK, así que ni siquiera cambia lo leído y lo no leído.
 */

import { createHash } from 'node:crypto';

import { ImapFlow, type ImapFlowOptions } from 'imapflow';

import { MailAuthError, type Mailbox, type MailboxMessage } from './check.ts';
import { findPart, htmlToText, tidy, type BodyNode } from './text.ts';

const MAX_BODY_BYTES = 200 * 1024;
/** Por debajo de esto el texto plano suele ser un «ábrelo en el navegador». */
const MIN_PLAIN_CHARS = 60;

/** Lo que se usa del cliente. Los tests pasan uno falso y comprueban que no se llama a nada más. */
export interface ImapClient {
  connect(): Promise<unknown>;
  list(): Promise<{ path: string; specialUse?: string }[]>;
  mailboxOpen(path: string, options: { readOnly: true }): Promise<unknown>;
  search(query: { since: string }, options: { uid: true }): Promise<number[] | false>;
  fetchAll(range: number[], query: Record<string, unknown>, options: { uid: true }): Promise<FetchedMessage[]>;
  download(
    range: string,
    part: string,
    options: { uid: true; maxBytes: number },
  ): Promise<{ content?: AsyncIterable<Buffer | string> }>;
  logout(): Promise<unknown>;
  close(): void;
  on(event: 'error', listener: (err: unknown) => void): unknown;
}

interface FetchedMessage {
  uid: number;
  threadId?: string;
  internalDate?: Date | string;
  bodyStructure?: BodyNode;
  envelope?: {
    subject?: string;
    messageId?: string;
    from?: { name?: string; address?: string }[];
  };
}

interface Ref {
  folder: string;
  uid: number;
  plain: string | null;
  html: string | null;
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const realClient = (options: ImapFlowOptions) => new ImapFlow(options) as unknown as ImapClient;

export async function openGmail(
  { address, password }: { address: string; password: string },
  createClient: (options: ImapFlowOptions) => ImapClient = realClient,
): Promise<Mailbox> {
  const client = createClient({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: address, pass: password },
    // Su registro incluye asuntos y remitentes.
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  // Sin quien lo escuche, un corte de red tumbaría el proceso entero.
  client.on('error', () => undefined);

  try {
    await client.connect();
  } catch (err) {
    client.close();
    const e = err as { authenticationFailed?: boolean; serverResponseCode?: string };
    // UNAVAILABLE es un fallo pasajero de Google, no una contraseña incorrecta.
    if (e.authenticationFailed && e.serverResponseCode !== 'UNAVAILABLE') throw new MailAuthError('Rejected');
    throw err;
  }

  let opened: string | null = null;
  const open = async (path: string) => {
    if (opened === path) return;
    await client.mailboxOpen(path, { readOnly: true });
    opened = path;
  };

  const read = async (ref: Ref, part: string) => {
    await open(ref.folder);
    const { content } = await client.download(String(ref.uid), part, { uid: true, maxBytes: MAX_BODY_BYTES });
    if (!content) return '';
    const chunks: Buffer[] = [];
    for await (const chunk of content) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf8');
  };

  return {
    async list(since) {
      const folders = await client.list();
      const special = (use: string) => folders.find((f) => f.specialUse === use)?.path;
      // «Todos» puede estar oculto para IMAP en los ajustes de Gmail.
      const paths = [special('\\All') ?? 'INBOX', special('\\Junk')].filter((p): p is string => Boolean(p));
      const messages: MailboxMessage[] = [];
      for (const folder of paths) {
        await open(folder);
        const uids = (await client.search({ since }, { uid: true })) || [];
        if (uids.length === 0) continue;
        const rows = await client.fetchAll(
          uids,
          { uid: true, envelope: true, internalDate: true, bodyStructure: true, threadId: true },
          { uid: true },
        );
        for (const row of rows) {
          const from = row.envelope?.from?.[0];
          const receivedAt = new Date(row.internalDate ?? Number.NaN);
          if (!from?.address || Number.isNaN(receivedAt.getTime())) continue;
          const ref: Ref = {
            folder,
            uid: row.uid,
            plain: findPart(row.bodyStructure, 'text/plain'),
            html: findPart(row.bodyStructure, 'text/html'),
          };
          messages.push({
            hash: hash(row.envelope?.messageId ?? `${folder}:${row.uid}:${receivedAt.toISOString()}`),
            threadHash: row.threadId ? hash(row.threadId) : null,
            fromName: from.name ?? '',
            fromAddress: from.address,
            subject: row.envelope?.subject ?? '',
            receivedAt,
            ref,
          });
        }
      }
      return messages;
    },
    async text(message) {
      const ref = message.ref as Ref;
      const plain = ref.plain ? tidy(await read(ref, ref.plain)) : '';
      if (plain.length >= MIN_PLAIN_CHARS || !ref.html) return plain;
      return htmlToText(await read(ref, ref.html)) || plain;
    },
    async close() {
      try {
        await client.logout();
      } catch {
        client.close();
      }
    },
  };
}
