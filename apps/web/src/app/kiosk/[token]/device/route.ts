import { resolveKiosk } from '@/lib/kiosk-auth';
import { readKioskControl, reportKioskStatus } from '@/lib/kiosk-control';
import { statusSchema } from '@/lib/kiosk/control-logic';
import { kioskJson, kioskNotFound } from '@/lib/kiosk/respond';

export const dynamic = 'force-dynamic';

const MAX_BODY = 2_000;

/**
 * Sincronización de la app nativa del iPad: deja su informe y se lleva los
 * ajustes. Sólo lee ajustes; cambiarlos exige sesión en Avyra.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await resolveKiosk(token);
  if (!kiosk) return kioskNotFound();

  const text = await request.text().catch(() => '');
  let body: unknown = null;
  if (text.length <= MAX_BODY) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  const status = statusSchema.safeParse(body);
  if (!status.success) return kioskJson(400, { ok: false, error: 'invalid_status' });

  // Guardar el informe no puede dejar al iPad sin sus ajustes.
  await reportKioskStatus(kiosk.deviceId, status.data).catch(() => undefined);
  return kioskJson(200, { v: 1, ...(await readKioskControl(kiosk.deviceId)) });
}
