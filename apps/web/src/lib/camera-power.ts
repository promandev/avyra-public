/**
 * Comprueba que una cámara yi-hack está en marcha. Sin imports `@/` ni APIs de
 * Next: lo cargan los tests de `node --test`.
 */
import { cameraFetchJsonResult } from './camera-fetch.ts';

const TIMEOUT_MS = 8_000;

/**
 * `true` si la cámara contesta. Si contesta pero está apagada en sus propios
 * ajustes (`SWITCH_ON=no`), la enciende. Sin corriente no hay nada que hacer.
 */
export async function ensureCameraOn(base: string): Promise<boolean> {
  const res = await cameraFetchJsonResult<Record<string, unknown>>(
    `${base}/cgi-bin/get_configs.sh?conf=camera`,
    TIMEOUT_MS,
  );
  // Otro firmware: contesta, así que tiene corriente y red.
  if (!res.ok) return res.error === 'HTTP 404' || res.error === 'JSON inválido';
  if (res.data?.SWITCH_ON === 'no') {
    // Aplicar y guardar van por separado (ver `camera-detection.ts`).
    await cameraFetchJsonResult(`${base}/cgi-bin/camera_settings.sh?switch_on=yes`, TIMEOUT_MS);
    await cameraFetchJsonResult(`${base}/cgi-bin/set_configs.sh?conf=camera`, TIMEOUT_MS, { SWITCH_ON: 'yes' });
  }
  return true;
}
