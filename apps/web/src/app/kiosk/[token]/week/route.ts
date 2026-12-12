import { resolveKiosk } from '@/lib/kiosk-auth';
import { loadWeek } from '@/lib/kiosk/data';
import { renderWeek } from '@/lib/kiosk/render';
import { kioskContext, kioskNotFound, pageResponse } from '@/lib/kiosk/respond';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();
  const ctx = kioskContext(kiosk, token);
  const data = await loadWeek(kiosk);
  return pageResponse(ctx, kiosk.locale, data.now, renderWeek(ctx, data));
}
