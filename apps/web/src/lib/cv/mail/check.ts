/**
 * Revisión del correo: busca, filtra, clasifica, apunta y avisa. Sin BD, red ni
 * Next: el buzón, el almacén, el modelo y el aviso se inyectan (ver `runtime.ts`).
 */

import { madridDate } from '../../madrid-time.ts';
import type { ApplicationStatus, NewApplicationEntry } from '../application.ts';
import type { ClaudeRequest, ClaudeResult } from '../worker';
import {
  buildMailPrompt,
  buildMailSchema,
  decide,
  InvalidMailAnswer,
  MAIL_BATCH,
  MAIL_SYSTEM_PROMPT,
  parseFindings,
  type ActivePosting,
  type CandidateMail,
} from './classify.ts';
import { isCandidate, type MailEnvelope } from './filter.ts';
import { AUTH_ERROR, isDue, NOTIFY_FAILURE_AFTER_MS, sinceDay, type CheckState } from './schedule.ts';

export interface MailAccount extends CheckState {
  userId: string;
  address: string;
  password: string;
  failingSince: Date | null;
  notifiedAt: Date | null;
}

export interface MailboxMessage extends MailEnvelope {
  /** Dónde está el texto; sólo lo entiende el buzón que lo devolvió. */
  ref: unknown;
}

export interface Mailbox {
  /** Mensajes desde ese día en todo el correo y en spam, sin su texto. */
  list(sinceDay: string): Promise<MailboxMessage[]>;
  text(message: MailboxMessage): Promise<string>;
  close(): Promise<void>;
}

export class MailAuthError extends Error {}

export interface CheckedMessage {
  hash: string;
  threadHash: string | null;
  outcome: 'recorded' | 'doubtful' | 'ignored';
  postingId: string | null;
  entry: NewApplicationEntry | null;
}

export interface MailStore {
  accounts(): Promise<MailAccount[]>;
  account(userId: string): Promise<MailAccount | null>;
  /** Candidaturas activas hoy, con su historial sin notas. */
  activePostings(userId: string, today: string): Promise<ActivePosting[]>;
  seen(userId: string): Promise<{ hashes: Set<string>; threads: Set<string> }>;
  /** Guarda huella y entrada a la vez. false si ese correo ya estaba. */
  save(userId: string, message: CheckedMessage): Promise<boolean>;
  startAttempt(userId: string, at: Date): Promise<void>;
  finish(userId: string, checkedAt: Date): Promise<void>;
  fail(userId: string, failure: { code: string; since: Date; notifiedAt: Date | null }): Promise<void>;
}

export interface MailNotification {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface MailCheckDeps {
  store: MailStore;
  open(account: Pick<MailAccount, 'address' | 'password'>): Promise<Mailbox>;
  classify(input: ClaudeRequest): Promise<ClaudeResult>;
  notify(userId: string, message: MailNotification): Promise<unknown>;
  log(message: string): void;
  now(): Date;
}

export type CheckResult =
  | { ok: true; recorded: number; doubtful: number }
  | { ok: false; code: string };

interface News {
  recorded: { posting: ActivePosting; entry: NewApplicationEntry }[];
  doubtful: MailEnvelope[];
}

class CheckFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Los avisos de la app van en español. */
const STATUS_LABEL: Record<ApplicationStatus, string> = {
  sent: 'Enviada',
  received: 'Recibida',
  in_process: 'En proceso',
  technical_test: 'Prueba técnica',
  offer: 'Oferta',
  rejected: 'Rechazada',
  no_reply: 'Sin respuesta',
};

const TAG = 'cv-mail';
const LIST_URL = '/dashboard/cv?tab=postings';
const nameOf = (p: ActivePosting) => p.company || p.title || 'Oferta';
const doubtText = (m: MailEnvelope) => `${m.fromName || m.fromAddress}: ${m.subject}`.slice(0, 160);

export function newsNotification({ recorded, doubtful }: News): MailNotification | null {
  const [first] = recorded;
  const [doubt] = doubtful;
  if (first && recorded.length === 1 && !doubt) {
    return {
      title: `✉️ ${nameOf(first.posting)}: ${STATUS_LABEL[first.entry.status]}`,
      body: first.entry.note ?? first.posting.title ?? '',
      url: `/dashboard/cv/${first.posting.id}`,
      tag: TAG,
    };
  }
  if (!first && doubt && doubtful.length === 1) {
    return { title: '✉️ Respuesta sin identificar', body: doubtText(doubt), url: LIST_URL, tag: TAG };
  }
  if (!first && !doubt) return null;
  return {
    title: '✉️ Novedades en tus candidaturas',
    body: [
      ...recorded.map((r) => `${nameOf(r.posting)}: ${STATUS_LABEL[r.entry.status]}`),
      ...doubtful.map((m) => `Sin identificar · ${doubtText(m)}`),
    ].join('\n'),
    url: LIST_URL,
    tag: TAG,
  };
}

async function readNews(deps: MailCheckDeps, account: MailAccount, now: Date, news: News): Promise<void> {
  const { store } = deps;
  const { userId } = account;
  const today = madridDate(now);
  const postings = await store.activePostings(userId, today);
  if (postings.length === 0) return;

  const mailbox = await deps.open(account);
  let mails: CandidateMail[];
  try {
    const { hashes, threads } = await store.seen(userId);
    const ctx = { companies: postings.map((p) => p.company), knownThreads: threads, ownAddress: account.address };
    // El mismo mensaje puede venir por dos carpetas.
    const found = new Map<string, MailboxMessage>();
    for (const m of await mailbox.list(sinceDay(account.lastCheckedAt, now))) {
      if (!hashes.has(m.hash) && !found.has(m.hash) && isCandidate(m, ctx)) found.set(m.hash, m);
    }
    const ordered = [...found.values()].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    mails = [];
    for (const m of ordered) mails.push({ ...m, text: await mailbox.text(m) });
  } finally {
    // El modelo puede tardar minutos: la conexión no se queda abierta esperándolo.
    await mailbox.close().catch(() => undefined);
  }

  for (let i = 0; i < mails.length; i += MAIL_BATCH) {
    const batch = mails.slice(i, i + MAIL_BATCH);
    const answer = await deps.classify({
      system: MAIL_SYSTEM_PROMPT,
      prompt: buildMailPrompt(batch, postings),
      schema: buildMailSchema(batch.length, postings.length),
    });
    if (!answer.ok) throw new CheckFailure(answer.code);
    const findings = parseFindings(answer.output, batch, postings);
    for (const [j, mail] of batch.entries()) {
      const decision = decide(findings[j]!, mail.receivedAt, today);
      const entry = decision.outcome === 'recorded' ? decision.entry : null;
      const saved = await store.save(userId, {
        hash: mail.hash,
        threadHash: decision.outcome === 'ignored' && !decision.posting ? null : mail.threadHash,
        outcome: decision.outcome,
        postingId: decision.posting?.id ?? null,
        entry,
      });
      if (!saved) continue;
      if (decision.outcome === 'doubtful') news.doubtful.push(mail);
      if (decision.outcome === 'recorded') {
        const { posting } = decision;
        news.recorded.push({ posting, entry: decision.entry });
        // Los siguientes correos de esta tanda ya cuentan con esta entrada.
        const at = new Date().toISOString();
        posting.marks.push({ id: mail.hash, status: decision.entry.status, happenedOn: decision.entry.happenedOn, createdAt: at });
      }
    }
  }
}

const codeOf = (err: unknown) =>
  err instanceof MailAuthError
    ? AUTH_ERROR
    : err instanceof CheckFailure
      ? err.code
      : err instanceof InvalidMailAnswer
        ? 'invalid_output'
        : 'mail_unreachable';

export async function checkAccount(deps: MailCheckDeps, account: MailAccount): Promise<CheckResult> {
  const { store } = deps;
  const now = deps.now();
  const news: News = { recorded: [], doubtful: [] };
  const notify = (message: MailNotification) =>
    deps.notify(account.userId, message).catch((err) => deps.log(`[cv-mail] Push failed: ${err instanceof Error ? err.message : String(err)}`));
  await store.startAttempt(account.userId, now);

  let result: CheckResult;
  try {
    await readNews(deps, account, now, news);
    await store.finish(account.userId, now);
    result = { ok: true, recorded: news.recorded.length, doubtful: news.doubtful.length };
  } catch (err) {
    const code = codeOf(err);
    const since = account.failingSince ?? now;
    const mustNotify =
      !account.notifiedAt && (code === AUTH_ERROR || now.getTime() - since.getTime() >= NOTIFY_FAILURE_AFTER_MS);
    await store.fail(account.userId, { code, since, notifiedAt: mustNotify ? now : account.notifiedAt });
    if (mustNotify) {
      await notify({
        title: '⚠️ No se puede revisar el correo',
        body: code === AUTH_ERROR ? 'Gmail ha rechazado la contraseña de aplicación.' : 'Lleva tres días fallando.',
        url: LIST_URL,
        tag: `${TAG}-error`,
      });
    }
    result = { ok: false, code };
  }

  // Lo apuntado antes de un fallo no se vuelve a leer: hay que avisarlo ahora.
  const message = newsNotification(news);
  if (message) await notify(message);
  deps.log(
    `[cv-mail] ${result.ok ? 'Checked' : `Failed (${result.code})`}: ${news.recorded.length} recorded, ${news.doubtful.length} doubtful`,
  );
  return result;
}

export interface MailChecker {
  /** Vuelta periódica: revisa sólo los buzones a los que les toca. */
  tick(): Promise<void>;
  /** A petición del dueño, toque o no. false si ya hay una en marcha o no hay buzón. */
  checkNow(userId: string): Promise<boolean>;
  readonly running: boolean;
}

export function createMailChecker(deps: MailCheckDeps): MailChecker {
  let running = false;

  return {
    get running() {
      return running;
    },
    async tick() {
      if (running) return;
      running = true;
      try {
        const now = deps.now();
        for (const account of await deps.store.accounts()) {
          if (!isDue(account, now)) continue;
          // Sin nada en trámite no se abre el buzón ni cuenta como intento.
          if ((await deps.store.activePostings(account.userId, madridDate(now))).length === 0) continue;
          await checkAccount(deps, account);
        }
      } finally {
        running = false;
      }
    },
    async checkNow(userId) {
      if (running) return false;
      running = true;
      let account: MailAccount | null;
      try {
        account = await deps.store.account(userId);
      } catch (err) {
        running = false;
        throw err;
      }
      if (!account) {
        running = false;
        return false;
      }
      // La petición no espera: el modelo puede tardar más de lo que aguanta el túnel.
      void checkAccount(deps, account)
        .catch((err) => deps.log(`[cv-mail] Check crashed: ${err instanceof Error ? err.message : String(err)}`))
        .finally(() => {
          running = false;
        });
      return true;
    },
  };
}
