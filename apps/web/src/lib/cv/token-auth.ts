import 'server-only';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { cvApiTokens, getDb } from '@pradomotica/db';
import { newId } from '../id';
import { isSuperAdmin } from '../super-admin';
import { bearerCvToken, generateCvToken, hashCvToken } from './token';

/**
 * Tokens del kit local. Sólo las rutas de `/api/cv/sync/` llaman a
 * `cvTokenUser`, así que un token no abre nada más de Avyra aunque se filtre.
 */

/** Usuario dueño del token de la cabecera, si el token existe, no está revocado y su dueño sigue siendo super admin. */
export async function cvTokenUser(request: Request): Promise<string | null> {
  const token = bearerCvToken(request.headers.get('authorization'));
  if (!token) return null;
  const db = getDb();
  const [row] = await db
    .select({ id: cvApiTokens.id, userId: cvApiTokens.userId })
    .from(cvApiTokens)
    .where(and(eq(cvApiTokens.tokenHash, hashCvToken(token)), isNull(cvApiTokens.revokedAt)))
    .limit(1);
  if (!row) return null;
  if (!(await isSuperAdmin(row.userId))) return null;
  await db.update(cvApiTokens).set({ lastUsedAt: new Date() }).where(eq(cvApiTokens.id, row.id));
  return row.userId;
}

export async function listCvTokens(userId: string) {
  return getDb()
    .select({
      id: cvApiTokens.id,
      name: cvApiTokens.name,
      lastUsedAt: cvApiTokens.lastUsedAt,
      revokedAt: cvApiTokens.revokedAt,
      createdAt: cvApiTokens.createdAt,
    })
    .from(cvApiTokens)
    .where(eq(cvApiTokens.userId, userId))
    .orderBy(desc(cvApiTokens.createdAt));
}

/** Crea un token y lo devuelve en claro: es la única vez que se puede ver. */
export async function createCvToken(userId: string, name: string): Promise<{ id: string; token: string }> {
  const token = generateCvToken();
  const id = newId();
  await getDb().insert(cvApiTokens).values({ id, userId, name, tokenHash: hashCvToken(token) });
  return { id, token };
}

export async function revokeCvToken(userId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .update(cvApiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(cvApiTokens.userId, userId), eq(cvApiTokens.id, id), isNull(cvApiTokens.revokedAt)))
    .returning({ id: cvApiTokens.id });
  return rows.length > 0;
}
