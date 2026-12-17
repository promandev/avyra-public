import 'server-only';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { and, eq } from 'drizzle-orm';

import { getDb, householdMembers, type HouseholdRole } from '@pradomotica/db';
import { auth } from './auth';
import { getActiveHouseholdId } from './household';
import { allowedSections, type HouseholdSection } from './household-sections';
import { isSuperAdmin } from './super-admin';

export interface SectionAccess {
  userId: string;
  householdId: string;
  role: HouseholdRole;
  superAdmin: boolean;
  allowed: ReadonlySet<HouseholdSection>;
}

/**
 * Qué secciones del hogar activo puede abrir quien hace la petición. Una sola
 * lectura por petición (`cache`): la comparten layout, menú, página y acciones.
 * `null` sin sesión o sin hogar activo.
 */
export const getSectionAccess = cache(async (): Promise<SectionAccess | null> => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const householdId = await getActiveHouseholdId(userId);
  if (!householdId) return null;

  const [[member], superAdmin] = await Promise.all([
    getDb()
      .select({ role: householdMembers.role, denied: householdMembers.deniedSections })
      .from(householdMembers)
      .where(and(eq(householdMembers.householdId, householdId), eq(householdMembers.userId, userId)))
      .limit(1),
    isSuperAdmin(userId),
  ]);
  if (!member) return null;

  return {
    userId,
    householdId,
    role: member.role,
    superAdmin,
    allowed: new Set(allowedSections(member.role, member.denied, superAdmin)),
  };
});

/**
 * True sólo cuando hay un hogar activo y su propietario ha bloqueado esta
 * sección para este miembro. Sin sesión o sin hogar devuelve false: de eso ya
 * se encargan las comprobaciones de siempre, con sus propios mensajes.
 */
export async function isSectionDenied(section: HouseholdSection): Promise<boolean> {
  const access = await getSectionAccess();
  return !!access && !access.allowed.has(section);
}

/** El mismo "Sin permisos" que usan las acciones cuando el rol no alcanza. */
export async function sectionForbiddenMessage(): Promise<string> {
  const tc = await getTranslations('common');
  return tc('forbidden');
}

/**
 * Puerta de las páginas de una sección (para su `layout.tsx`): 404 si está
 * bloqueada, igual que las secciones del super admin. Ocultar el enlace del
 * menú no protege nada; esto sí.
 */
export async function requireSectionPage(section: HouseholdSection): Promise<void> {
  if (await isSectionDenied(section)) notFound();
}
