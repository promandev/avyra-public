import { notFound } from 'next/navigation';

import { getFamilyAccess } from '@/lib/family-access';

/**
 * Puerta de la sección: cualquier miembro del hogar, sea cual sea su rol. Las
 * acciones de servidor repiten la comprobación: esto sólo protege el render.
 */
export default async function FamilyLayout({ children }: { children: React.ReactNode }) {
  if (!(await getFamilyAccess())) notFound();
  return <>{children}</>;
}
