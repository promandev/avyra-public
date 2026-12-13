import { resolveKiosk } from '@/lib/kiosk-auth';
import { parseKioskAction } from '@/lib/kiosk/action-input';
import { runKioskAction } from '@/lib/kiosk/actions';
import { kioskJson, kioskNotFound, kioskRedirect } from '@/lib/kiosk/respond';
import { sectionForAction } from '@/lib/kiosk/sections';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();

  const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
  const form = await request.formData().catch(() => null);
  const input = form ? parseKioskAction(form) : null;
  // Fuera de la lista blanca siempre es 400, con o sin JavaScript.
  if (!input) return kioskJson(400, { ok: false, error: 'invalid_action' });

  const result = await runKioskAction(kiosk, input);
  if (wantsJson) {
    return kioskJson(
      result.status,
      result.status === 200 ? { ok: true, brightness: result.brightness } : { ok: false, error: result.error },
    );
  }
  // Sin JavaScript se vuelve a la sección, que enseña el estado real; sólo un
  // intento de escribir donde no toca responde con error.
  if (result.status === 403) return kioskJson(403, { ok: false, error: result.error });
  return kioskRedirect(token, sectionForAction(input.action), 'week' in input ? input.week : 0);
}
