import 'server-only';
import { and, eq } from 'drizzle-orm';

import { getDb, householdMembers } from '@pradomotica/db';
import { deniedFromAllowed } from './household-sections';
import { viewerSectionsInput } from './household-sections-input';
import { isSuperAdmin } from './super-admin';

/**
 * Quién puede decidir las secciones de los usuarios de solo lectura de un
 * hogar: un propietario de ese hogar o el super admin. Los admins no.
 */
export async function canConfigureSections(actorId: string, householdId: string): Promise<boolean> {
  if (await isSuperAdmin(actorId)) return true;
  const [row] = await getDb()
    .select({ role: householdMembers.role })
    .from(householdMembers)
    .where(and(eq(householdMembers.householdId, householdId), eq(householdMembers.userId, actorId)))
    .limit(1);
  return row?.role === 'owner';
}

export type UpdateViewerSectionsResult = 'ok' | 'invalid' | 'forbidden' | 'not-viewer';

/**
 * Guarda las secciones que quedan marcadas para un viewer (se almacena el
 * complemento). Es la única puerta de escritura: Miembros y el panel de admin
 * la llaman, y aquí se repite la comprobación de permisos en cada llamada.
 */
export async function updateViewerSections(actorId: string, raw: unknown): Promise<UpdateViewerSectionsResult> {
  const parsed = viewerSectionsInput.safeParse(raw);
  if (!parsed.success) return 'invalid';
  const { householdId, userId, allowed } = parsed.data;

  if (!(await canConfigureSections(actorId, householdId))) return 'forbidden';

  const updated = await getDb()
    .update(householdMembers)
    .set({ deniedSections: deniedFromAllowed(allowed) })
    .where(
      and(
        eq(householdMembers.householdId, householdId),
        eq(householdMembers.userId, userId),
        eq(householdMembers.role, 'viewer'),
      ),
    )
    .returning({ userId: householdMembers.userId });

  return updated.length > 0 ? 'ok' : 'not-viewer';
}
