import { notFound } from 'next/navigation';

import { getSuperAdminSession } from '@/lib/super-admin';

/**
 * Puerta de la sección Currículum. 404 en vez de 403 para no confirmar que la
 * ruta existe. Las rutas de `/api/cv` repiten la comprobación por su cuenta.
 */
export default async function CvLayout({ children }: { children: React.ReactNode }) {
  const session = await getSuperAdminSession();
  if (!session) notFound();
  return <>{children}</>;
}
