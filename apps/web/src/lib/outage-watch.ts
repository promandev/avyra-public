import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { uptime } from 'node:os';
import { and, eq, inArray, sql } from 'drizzle-orm';
import webPush from 'web-push';

import { auditLog, getDb, householdMembers, pushSubscriptions, users } from '@pradomotica/db';
import { env } from './env';
import { logEvent, recordEvent } from './event-log';
import { DOWN_ALERT, likelyCause, outageRecipients, returnAlert, type Outage } from './outage';
import { sendPushToUser } from './push';

/** El teléfono puede estar sin cobertura: el aviso le espera medio día. */
const TTL_S = 12 * 60 * 60;

let failing = false;

async function recipients(): Promise<string[]> {
  const members = await getDb()
    .select({ userId: householdMembers.userId, role: householdMembers.role, pushEnabled: users.pushEnabled })
    .from(householdMembers)
    .innerJoin(users, eq(users.id, householdMembers.userId));
  return outageRecipients(members);
}

/**
 * Avisos de caída listos para enviar: cifrados para cada dispositivo y firmados. Con
 * ellos el vigilante sólo puede mandar ese texto; las claves no salen de aquí.
 */
async function sealAlerts() {
  const ids = await recipients();
  if (ids.length === 0) return [];
  webPush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);
  const subs = await getDb().select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, ids));
  return subs.flatMap((sub) => {
    try {
      const request = webPush.generateRequestDetails(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(DOWN_ALERT),
        { TTL: TTL_S },
      );
      const headers = Object.fromEntries(
        Object.entries(request.headers)
          .filter(([name]) => name.toLowerCase() !== 'content-length')
          .map(([name, value]) => [name, String(value)]),
      );
      return [{ url: request.endpoint, headers, body: Buffer.from(request.body!).toString('base64') }];
    } catch (err) {
      // Una suscripción estropeada no puede dejar sin aviso a las demás.
      console.error('[outage] Bad subscription:', err instanceof Error ? err.message : err);
      return [];
    }
  });
}

export async function renewOutageAlerts(): Promise<'off' | 'ok' | 'failed'> {
  const { OUTAGE_WATCH_URL: url, OUTAGE_WATCH_SECRET: secret } = env;
  if (!url || !secret || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return 'off';
  let error: string;
  try {
    const alerts = await sealAlerts();
    const res = await fetch(new URL('/alerts', url), {
      method: 'PUT',
      headers: { authorization: `Bearer ${secret}` },
      body: JSON.stringify({ alerts }),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.ok) {
      if (failing) logEvent('outage.watch_restored');
      failing = false;
      console.log(`[outage] Alerts renewed: ${alerts.length}`);
      return 'ok';
    }
    error = `HTTP ${res.status}`;
  } catch (err) {
    error = err instanceof Error ? ((err.cause as { code?: string })?.code ?? err.name) : 'error';
  }
  if (!failing) logEvent('outage.watch_failed', { metadata: { error } });
  failing = true;
  return 'failed';
}

export function isOutageWatch(authorization: string | null): boolean {
  const secret = env.OUTAGE_WATCH_SECRET;
  if (!secret || !authorization) return false;
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`));
}

/** Avyra ha vuelto: lo apunta y lo cuenta, una sola vez aunque el vigilante repita. */
export async function reportOutage(outage: Outage): Promise<void> {
  const from = outage.from.toISOString();
  const [told] = await getDb()
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.action, 'outage.ended'), sql`${auditLog.metadata}->>'from' = ${from}`))
    .limit(1);
  if (told) return;

  const cause = likelyCause(outage, uptime(), process.uptime());
  await recordEvent('outage.ended', { metadata: { from, to: outage.to.toISOString(), cause } });
  const payload = returnAlert(outage, cause);
  await Promise.allSettled((await recipients()).map((userId) => sendPushToUser(userId, payload)));
}
