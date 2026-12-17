import { requireSectionPage } from '@/lib/section-access';

/**
 * Puerta de la sección: 404 si el propietario la ha bloqueado para este usuario
 * de solo lectura. Las acciones de la sección repiten la comprobación.
 */
export default async function SectionLayout({ children }: { children: React.ReactNode }) {
  await requireSectionPage('cameras');
  return <>{children}</>;
}
