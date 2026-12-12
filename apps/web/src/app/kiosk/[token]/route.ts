import { resolveKiosk } from '@/lib/kiosk-auth';
import { loadHoy } from '@/lib/kiosk/data';
import { renderHoy } from '@/lib/kiosk/render';
import { kioskContext, kioskNotFound, pageResponse } from '@/lib/kiosk/respond';

/**
 * Vista «Hoy» del kiosco. Es un Route Handler con HTML propio a propósito: una
 * página de App Router llevaría el runtime de React 19, que Safari 12 no entiende.
 */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();
  const ctx = kioskContext(kiosk, token);
  const data = await loadHoy(kiosk);
  return pageResponse(ctx, kiosk.locale, data.now, renderHoy(ctx, data));
}
