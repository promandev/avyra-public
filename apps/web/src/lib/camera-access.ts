import { eq, and, inArray } from 'drizzle-orm';

import { getDb, cameras, devices, householdMembers, users } from '@pradomotica/db';
import type { HouseholdRole } from '@pradomotica/db';
import { canOpen } from './household-sections';
import { SUPER_ADMIN_EMAIL } from './super-admin';

/** Only this account may see or stream tablet-camera devices. Same identity as the platform super admin. */
export const ADMIN_EMAIL = SUPER_ADMIN_EMAIL;

/**
 * Valor de `cameras.model` que marca a la cámara de la tablet.
 *
 * Es lo único que la distingue de una cámara normal, y de ello dependen tanto
 * el gesto secreto que la revela como el hecho de que no aparezca en ningún
 * recuento. Estaba escrito a mano en media docena de sitios; vive aquí para
 * que no se vuelva a olvidar en uno de ellos.
 */
export const TABLET_CAMERA_MODEL = 'Tablet';

/**
 * Verifies the user belongs to the household that owns this camera device.
 * Tablet cameras are additionally restricted to ADMIN_EMAIL, regardless of
 * household membership — the UI already hides them from everyone else, and
 * this makes that restriction hold at the API level too. A viewer whose owner
 * denied them the Cameras section in that household is refused as well.
 */
export async function verifyCameraAccess(deviceId: string, userId: string): Promise<boolean> {
  return checkCameraMembership(deviceId, userId);
}

/**
 * Como `verifyCameraAccess`, pero además exige ser owner o admin del hogar de
 * la cámara (no del hogar activo: la ruta recibe un id que puede ser de otro
 * hogar del usuario). Para todo lo que cambia la cámara: editar, borrar,
 * cambiar su URL, vaciar su SD.
 */
export async function verifyCameraManage(deviceId: string, userId: string): Promise<boolean> {
  return checkCameraMembership(deviceId, userId, ['owner', 'admin']);
}

async function checkCameraMembership(
  deviceId: string,
  userId: string,
  roles?: HouseholdRole[],
): Promise<boolean> {
  const db = getDb();
  const [device] = await db
    .select({ householdId: devices.householdId, model: cameras.model })
    .from(devices)
    .innerJoin(cameras, eq(cameras.deviceId, devices.id))
    .where(eq(devices.id, deviceId))
    .limit(1);
  if (!device) return false;

  const [membership] = await db
    .select({ role: householdMembers.role, denied: householdMembers.deniedSections })
    .from(householdMembers)
    .where(
      and(
        eq(householdMembers.householdId, device.householdId),
        eq(householdMembers.userId, userId),
        roles ? inArray(householdMembers.role, roles) : undefined,
      ),
    )
    .limit(1);
  if (!membership) return false;

  // Sección Cámaras bloqueada para este viewer en el hogar de la cámara: como
  // si la cámara no existiera. El super admin queda fuera de los bloqueos.
  if (!canOpen(membership.role, membership.denied, false, 'cameras')) {
    const [user] = await db
      .select({ email: users.email, isAdmin: users.isAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const superAdmin = !!user && (user.isAdmin || user.email.toLowerCase() === SUPER_ADMIN_EMAIL);
    if (!superAdmin) return false;
  }

  if (device.model === TABLET_CAMERA_MODEL) {
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (user?.email !== ADMIN_EMAIL) return false;
  }

  return true;
}
