import 'server-only';
import { and, like, lt, or } from 'drizzle-orm';

import { auditLog, getDb } from '@pradomotica/db';
import { newId } from './id';

/**
 * Registro de la casa en `audit_log`: avisos, «Fuera de casa» y cámaras. Los
 * logs del contenedor se pierden con cada despliegue; esto no.
 *
 * Escribir aquí nunca debe romper a quien lo llama: todo error se traga.
 */
export interface EventEntry {
  userId?: string | null;
  /** Sobre qué: hogar, aparato o categoría. */
  target?: string | null;
  metadata?: Record<string, unknown>;
}

const RETENTION_MS = 30 * 24 * 60 * 60_000;
const PRUNE_EVERY_MS = 6 * 60 * 60_000;
let lastPruneAt = 0;

type EventAction = `push.${string}` | `away.${string}` | `camera.${string}` | `outage.${string}`;

export function logEvent(action: EventAction, entry: EventEntry = {}): void {
  void write(action, entry).catch((err) =>
    console.error('[event-log] Write failed:', err instanceof Error ? err.message : err),
  );
}

/** Como `logEvent`, pero espera a que quede guardado y falla si no se puede. */
export async function recordEvent(action: EventAction, entry: EventEntry = {}): Promise<void> {
  await write(action, entry);
}

async function write(action: string, { userId, target, metadata }: EventEntry): Promise<void> {
  const db = getDb();
  await db.insert(auditLog).values({
    id: newId(),
    userId: userId ?? null,
    action,
    target: target ?? null,
    metadata: metadata ?? null,
  });

  const now = Date.now();
  if (now - lastPruneAt < PRUNE_EVERY_MS) return;
  lastPruneAt = now;
  await db
    .delete(auditLog)
    .where(
      and(
        lt(auditLog.createdAt, new Date(now - RETENTION_MS)),
        or(...['push.%', 'away.%', 'camera.%', 'outage.%'].map((prefix) => like(auditLog.action, prefix))),
      ),
    );
}
