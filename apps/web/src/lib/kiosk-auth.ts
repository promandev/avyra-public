import 'server-only';

import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, kioskDevices, type KioskDevice } from '@pradomotica/db';
import { z } from 'zod';
import { generateKioskToken, hashKioskToken, isPlausibleKioskToken } from './kiosk-token';
import { newId } from './id';

export interface KioskPrincipal {
  deviceId: string;
  householdId: string;
  name: string;
  locale: 'es' | 'en' | 'fr';
}

/**
 * Pantalla de kiosco a partir del secreto de la URL, o `null` (siempre un 404 sin
 * más) si no existe o está revocada. No distingue entre los dos casos a propósito.
 *
 * `last_seen_at` se escribe como mucho cada 15 minutos para no machacar la microSD
 * de la Raspberry con una escritura por pantalla refrescada.
 */
export async function resolveKiosk(token: string): Promise<KioskPrincipal | null> {
  if (!isPlausibleKioskToken(token)) return null;
  const db = getDb();
  const [device] = await db
    .select()
    .from(kioskDevices)
    .where(and(eq(kioskDevices.tokenHash, hashKioskToken(token)), isNull(kioskDevices.revokedAt)))
    .limit(1);
  if (!device) return null;

  const seen = device.lastSeenAt;
  if (!seen || Date.now() - seen.getTime() > 15 * 60_000) {
    // Condicional en la propia sentencia: dos peticiones a la vez no escriben dos veces.
    void db
      .update(kioskDevices)
      .set({ lastSeenAt: new Date() })
      .where(
        and(
          eq(kioskDevices.id, device.id),
          sql`(${kioskDevices.lastSeenAt} IS NULL OR ${kioskDevices.lastSeenAt} < now() - interval '15 minutes')`,
        ),
      )
      .catch(() => undefined);
  }
  return { deviceId: device.id, householdId: device.householdId, name: device.name, locale: device.locale };
}

const deviceSchema = z.object({
  name: z.string().trim().min(1, 'name_required').max(40, 'name_too_long'),
  locale: z.enum(['es', 'en', 'fr']).default('es'),
});

export type KioskDeviceError = 'name_required' | 'name_too_long' | 'not_found' | 'invalid';

export interface KioskDeviceView {
  id: string;
  name: string;
  locale: 'es' | 'en' | 'fr';
  createdAt: Date;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
}

const toView = (d: KioskDevice): KioskDeviceView => ({
  id: d.id,
  name: d.name,
  locale: d.locale,
  createdAt: d.createdAt,
  lastSeenAt: d.lastSeenAt,
  revokedAt: d.revokedAt,
});

/** Lista sin el hash ni nada con lo que reconstruir la URL: el secreto sólo se ve al crearlo. */
export async function listKioskDevices(householdId: string): Promise<KioskDeviceView[]> {
  const rows = await getDb()
    .select()
    .from(kioskDevices)
    .where(eq(kioskDevices.householdId, householdId))
    .orderBy(asc(kioskDevices.createdAt));
  return rows.map(toView);
}

export async function createKioskDevice(
  householdId: string,
  userId: string,
  raw: unknown,
): Promise<{ ok: true; device: KioskDeviceView; token: string } | { ok: false; error: KioskDeviceError }> {
  const parsed = deviceSchema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).find((m) => m === 'name_required' || m === 'name_too_long');
    return { ok: false, error: (msg as KioskDeviceError | undefined) ?? 'invalid' };
  }
  const token = generateKioskToken();
  const [device] = await getDb()
    .insert(kioskDevices)
    .values({
      id: newId(),
      householdId,
      name: parsed.data.name,
      locale: parsed.data.locale,
      tokenHash: hashKioskToken(token),
      createdByUserId: userId,
    })
    .returning();
  return { ok: true, device: toView(device!), token };
}

export async function renameKioskDevice(
  householdId: string,
  deviceId: string,
  raw: unknown,
): Promise<{ ok: true } | { ok: false; error: KioskDeviceError }> {
  const parsed = deviceSchema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).find((m) => m === 'name_required' || m === 'name_too_long');
    return { ok: false, error: (msg as KioskDeviceError | undefined) ?? 'invalid' };
  }
  const rows = await getDb()
    .update(kioskDevices)
    .set({ name: parsed.data.name, locale: parsed.data.locale, updatedAt: new Date() })
    .where(and(eq(kioskDevices.id, deviceId), eq(kioskDevices.householdId, householdId)))
    .returning({ id: kioskDevices.id });
  return rows.length > 0 ? { ok: true } : { ok: false, error: 'not_found' };
}

/** Revocar es inmediato: la siguiente petición con ese secreto recibe un 404. */
export async function revokeKioskDevice(householdId: string, deviceId: string): Promise<boolean> {
  const rows = await getDb()
    .update(kioskDevices)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(kioskDevices.id, deviceId),
        eq(kioskDevices.householdId, householdId),
        isNull(kioskDevices.revokedAt),
      ),
    )
    .returning({ id: kioskDevices.id });
  return rows.length > 0;
}
