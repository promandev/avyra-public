import { resolveKiosk } from '@/lib/kiosk-auth';
import { endAwayFromScreen, readKioskControl, reportKioskStatus } from '@/lib/kiosk-control';
import { statusSchema } from '@/lib/kiosk/control-logic';
import { kioskJson, kioskNotFound } from '@/lib/kiosk/respond';

export const dynamic = 'force-dynamic';

const MAX_BODY = 2_000;

/**
 * Sincronización de la app nativa del iPad: deja su informe y se lleva los
 * ajustes. Cambiarlos exige sesión en Avyra; lo único que un informe puede hacer
 * es dar por terminado un «Me voy» puesto en la propia pantalla.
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
  if (status.data.awayEnded !== undefined) {
    // Si no se puede guardar, el iPad lo repite en el siguiente informe.
    await endAwayFromScreen(kiosk.deviceId, status.data.awayEnded).catch(() => undefined);
  }
  return kioskJson(200, { v: 1, ...(await readKioskControl(kiosk.deviceId)) });
}
