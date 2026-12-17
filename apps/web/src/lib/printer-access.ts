import 'server-only';

import { auth } from './auth';
import { getActiveHouseholdRole } from './household';
import { isSectionDenied } from './section-access';

/**
 * Puerta de la sección Impresora: cualquier miembro de un hogar, sea cual sea
 * su rol, igual que el aspirador, salvo que el propietario se la haya bloqueado
 * a un usuario de solo lectura. Devuelve la sesión o `null`.
 *
 * La usan el layout y las rutas de `/api/printer`: ocultar el enlace no protege nada.
 */
export async function getPrinterSession() {
  const session = await auth();
  if (!session?.user?.id) return null;
  if (!(await getActiveHouseholdRole(session.user.id))) return null;
  return (await isSectionDenied('printer')) ? null : session;
}
