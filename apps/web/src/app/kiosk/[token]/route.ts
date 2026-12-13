import { resolveKiosk } from '@/lib/kiosk-auth';
import { loadKiosk } from '@/lib/kiosk/data';
import { kioskContext, kioskNotFound, pageResponse } from '@/lib/kiosk/respond';
import { parseSection, parseWeek } from '@/lib/kiosk/sections';

/**
 * El kiosco entero en un documento: salvapantallas y secciones. Es un Route
 * Handler con HTML propio a propósito: una página de App Router llevaría el
 * runtime de React 19, que Safari 12 no entiende.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();
  const query = new URL(request.url).searchParams;
  const week = parseWeek(query.get('w'));
  const data = await loadKiosk(kiosk, {
    section: parseSection(query.get('s')) ?? 'calendar',
    // Sin sección en la dirección se arranca en reposo.
    saver: !query.has('s'),
    week,
  });
  return pageResponse(kioskContext(kiosk, token), kiosk.locale, data, week);
}
