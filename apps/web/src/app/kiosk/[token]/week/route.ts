import { resolveKiosk } from '@/lib/kiosk-auth';
import { kioskNotFound, kioskRedirect } from '@/lib/kiosk/respond';

export const dynamic = 'force-dynamic';

/** La antigua vista «Semana» es ahora la sección Calendario. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();
  return kioskRedirect(token, 'calendar');
}
