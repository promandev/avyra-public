import 'server-only';
import { and, eq, lt } from 'drizzle-orm';

import { cvApplicationEvents, cvMailAccount, cvMailMessages, cvPostings, getDb } from '@pradomotica/db';
import { decrypt, encrypt } from '../../crypto';
import { newId } from '../../id';
import { currentMark, groupOf } from '../application';
import { listApplicationMarks } from '../store';
import type { MailAccount, MailStore } from './check';

/** Acceso a la BD de la revisión del correo. */

const KEEP_MESSAGES_MS = 180 * 24 * 60 * 60 * 1000;

const toAccount = ({ passwordEnc, ...row }: typeof cvMailAccount.$inferSelect): MailAccount => ({
  ...row,
  password: decrypt(passwordEnc),
});

export const cvMailStore: MailStore = {
  async accounts() {
    return (await getDb().select().from(cvMailAccount)).map(toAccount);
  },
  async account(userId) {
    const [row] = await getDb().select().from(cvMailAccount).where(eq(cvMailAccount.userId, userId)).limit(1);
    return row ? toAccount(row) : null;
  },
  async activePostings(userId, today) {
    const [marks, rows] = await Promise.all([
      listApplicationMarks(userId),
      getDb()
        .select({ id: cvPostings.id, company: cvPostings.company, title: cvPostings.title })
        .from(cvPostings)
        .where(and(eq(cvPostings.userId, userId), eq(cvPostings.kind, 'posting'))),
    ]);
    return rows
      .map((row) => ({ ...row, marks: marks.get(row.id) ?? [] }))
      .filter((row) => groupOf(currentMark(row.marks), today) === 'active');
  },
  async seen(userId) {
    const rows = await getDb()
      .select({ hash: cvMailMessages.messageHash, thread: cvMailMessages.threadHash })
      .from(cvMailMessages)
      .where(eq(cvMailMessages.userId, userId));
    return {
      hashes: new Set(rows.map((r) => r.hash)),
      threads: new Set(rows.flatMap((r) => (r.thread ? [r.thread] : []))),
    };
  },
  async save(userId, message) {
    return getDb().transaction(async (tx) => {
      const added = await tx
        .insert(cvMailMessages)
        .values({
          userId,
          messageHash: message.hash,
          threadHash: message.threadHash,
          postingId: message.postingId,
          outcome: message.outcome,
        })
        .onConflictDoNothing()
        .returning({ hash: cvMailMessages.messageHash });
      if (added.length === 0) return false;
      if (message.entry && message.postingId) {
        await tx
          .insert(cvApplicationEvents)
          .values({ id: newId(), postingId: message.postingId, ...message.entry, source: 'mail', createdAt: new Date() });
      }
      return true;
    });
  },
  async startAttempt(userId, at) {
    await getDb().update(cvMailAccount).set({ lastAttemptAt: at }).where(eq(cvMailAccount.userId, userId));
  },
  async finish(userId, checkedAt) {
    await getDb()
      .update(cvMailAccount)
      .set({ lastCheckedAt: checkedAt, failingSince: null, lastError: null, notifiedAt: null })
      .where(eq(cvMailAccount.userId, userId));
    await getDb()
      .delete(cvMailMessages)
      .where(lt(cvMailMessages.createdAt, new Date(checkedAt.getTime() - KEEP_MESSAGES_MS)));
  },
  async fail(userId, { code, since, notifiedAt }) {
    await getDb()
      .update(cvMailAccount)
      .set({ lastError: code, failingSince: since, notifiedAt })
      .where(eq(cvMailAccount.userId, userId));
  },
};

/** Lo que ve la página: nunca la contraseña. */
export interface MailAccountView {
  address: string;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export async function getMailAccountView(userId: string): Promise<MailAccountView | null> {
  const [row] = await getDb()
    .select({
      address: cvMailAccount.address,
      lastCheckedAt: cvMailAccount.lastCheckedAt,
      lastError: cvMailAccount.lastError,
    })
    .from(cvMailAccount)
    .where(eq(cvMailAccount.userId, userId))
    .limit(1);
  return row ? { ...row, lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null } : null;
}

/** Conecta el buzón o cambia su contraseña. Otra dirección empieza de cero; la misma sigue donde estaba. */
export async function saveMailAccount(userId: string, address: string, password: string): Promise<void> {
  const fresh = { passwordEnc: encrypt(password), lastAttemptAt: null, failingSince: null, lastError: null, notifiedAt: null };
  const previous = await getMailAccountView(userId);
  await getDb()
    .insert(cvMailAccount)
    .values({ userId, address, ...fresh })
    .onConflictDoUpdate({
      target: cvMailAccount.userId,
      set: { address, ...fresh, ...(previous?.address === address ? {} : { lastCheckedAt: null }) },
    });
}

export async function deleteMailAccount(userId: string): Promise<void> {
  await getDb().delete(cvMailAccount).where(eq(cvMailAccount.userId, userId));
}
