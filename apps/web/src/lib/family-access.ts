import 'server-only';

import type { HouseholdRole } from '@pradomotica/db';
import { auth } from './auth';
import { getActiveHouseholdId, getActiveHouseholdRole } from './household';
import { isSectionDenied } from './section-access';
import type { FamilyActor } from './family-types';

export interface FamilyAccess {
  userId: string;
  householdId: string;
  role: HouseholdRole;
  /** Propietario o admin: calendarios externos, equipos y pantallas de kiosco. */
  canManage: boolean;
  actor: FamilyActor;
}

/**
 * Puerta de la sección Familia: cualquier miembro del hogar activo, sea cual sea
 * su rol, salvo que el propietario se la haya bloqueado (usuarios de solo
 * lectura). Devuelve `null` sin sesión, sin hogar o con la sección bloqueada.
 * Ocultar el enlace no protege nada: cada acción de servidor y cada página la llaman.
 */
export async function getFamilyAccess(): Promise<FamilyAccess | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const [householdId, role] = await Promise.all([
    getActiveHouseholdId(userId),
    getActiveHouseholdRole(userId),
  ]);
  if (!householdId || !role) return null;
  if (await isSectionDenied('family')) return null;
  return {
    userId,
    householdId,
    role,
    canManage: role === 'owner' || role === 'admin',
    actor: { kind: 'user', userId },
  };
}

/** Como `getFamilyAccess`, pero exige propietario o admin. */
export async function getFamilyManageAccess(): Promise<FamilyAccess | null> {
  const access = await getFamilyAccess();
  return access?.canManage ? access : null;
}
