/**
 * Niveles de detección de una cámara yi-hack: umbral de ruido y sensibilidad al
 * movimiento, con los mismos valores que admite su firmware.
 *
 * La cámara es la única que los guarda; aquí no hay copia. Cambiarlos son dos
 * pasos, porque yi-hack los separa: `camera_settings.sh` los aplica en caliente
 * (pero no siempre los escribe) y `set_configs.sh` los escribe en `camera.conf`
 * (pero no los aplica). Después se releen para no dar por bueno nada a ciegas.
 *
 * Sin imports `@/` ni APIs de Next: lo cargan los tests de `node --test`.
 */
import { cameraFetchJsonResult } from './camera-fetch.ts';
import {
  MOTION_LEVELS,
  SOUND_THRESHOLDS,
  type DetectionMode,
  type DetectionPatch,
  type DetectionSettings,
  type MotionLevel,
  type SoundThreshold,
} from './camera-detection-levels.ts';

const READ_TIMEOUT_MS = 8_000;
/** `camera_settings.sh` duerme medio segundo por parámetro: tarda hasta unos 8 s. */
const APPLY_TIMEOUT_MS = 20_000;

/** `unsupported`: contesta, pero no es yi-hack. `rejected`: no se quedó con el valor. */
export type DetectionError = 'unreachable' | 'unsupported' | 'rejected';

export type DetectionResult =
  | { ok: true; settings: DetectionSettings }
  | { ok: false; error: DetectionError };

type RawConfig = Record<string, unknown>;

function soundThreshold(value: unknown): SoundThreshold | null {
  const n = Number(value);
  return SOUND_THRESHOLDS.find((t) => t === n) ?? null;
}

function motionLevel(value: unknown): MotionLevel | null {
  return MOTION_LEVELS.find((l) => l === value) ?? null;
}

/** Lo que devuelve `get_configs.sh?conf=camera`, o `null` si no es yi-hack. */
export function parseDetectionConfig(raw: unknown): DetectionSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const conf = raw as RawConfig;
  if (!('SENSITIVITY' in conf) || !('SOUND_SENSITIVITY' in conf)) return null;

  // Solo los firmwares 11 y 12 pueden apagar el movimiento genérico; en los
  // demás está siempre encendido, diga lo que diga MOTION_DETECTION.
  const canDisableMotion = /^1[12]/.test(String(conf.HOMEVER ?? ''));
  const modes: DetectionMode[] = [];
  if (!canDisableMotion || conf.MOTION_DETECTION === 'yes') {
    modes.push('motion');
  } else {
    if (conf.AI_HUMAN_DETECTION === 'yes') modes.push('human');
    if (conf.AI_ANIMAL_DETECTION === 'yes') modes.push('animal');
    if (conf.AI_VEHICLE_DETECTION === 'yes') modes.push('vehicle');
  }

  return {
    soundEnabled: conf.SOUND_DETECTION === 'yes',
    soundThreshold: soundThreshold(conf.SOUND_SENSITIVITY),
    motionSensitivity: motionLevel(conf.SENSITIVITY),
    modes,
  };
}

/** Acepta solo los tres campos y solo valores del firmware; `null` si algo sobra o no vale. */
export function parseDetectionPatch(body: unknown): DetectionPatch | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const patch: DetectionPatch = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'soundEnabled' && typeof value === 'boolean') {
      patch.soundEnabled = value;
    } else if (key === 'soundThreshold' && typeof value === 'number') {
      const threshold = soundThreshold(value);
      if (threshold === null) return null;
      patch.soundThreshold = threshold;
    } else if (key === 'motionSensitivity') {
      const level = motionLevel(value);
      if (level === null) return null;
      patch.motionSensitivity = level;
    } else {
      return null;
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Claves de `camera.conf`; `camera_settings.sh` usa las mismas en minúsculas. */
function toConfig(patch: DetectionPatch): Record<string, string> {
  const conf: Record<string, string> = {};
  if (patch.soundEnabled !== undefined) conf.SOUND_DETECTION = patch.soundEnabled ? 'yes' : 'no';
  if (patch.soundThreshold !== undefined) conf.SOUND_SENSITIVITY = String(patch.soundThreshold);
  if (patch.motionSensitivity !== undefined) conf.SENSITIVITY = patch.motionSensitivity;
  return conf;
}

/**
 * Raíz HTTP de la cámara a partir de la URL guardada. Conserva usuario y
 * contraseña: yi-hack usa los mismos para RTSP y para su web.
 */
export function cameraHttpBase(storedUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(storedUrl);
  } catch {
    return null;
  }
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  const auth = url.username ? `${url.username}${url.password ? `:${url.password}` : ''}@` : '';
  // El puerto de una URL RTSP es el del vídeo, no el de la web.
  return isHttp ? `${url.protocol}//${auth}${url.host}` : `http://${auth}${url.hostname}`;
}

export async function readDetection(base: string): Promise<DetectionResult> {
  const res = await cameraFetchJsonResult<unknown>(
    `${base}/cgi-bin/get_configs.sh?conf=camera`,
    READ_TIMEOUT_MS,
  );
  if (!res.ok) {
    const answered = res.error === 'HTTP 404' || res.error === 'JSON inválido';
    return { ok: false, error: answered ? 'unsupported' : 'unreachable' };
  }
  const settings = parseDetectionConfig(res.data);
  return settings ? { ok: true, settings } : { ok: false, error: 'unsupported' };
}

/** yi-hack contesta 200 siempre; el fallo va en `{"error":"true"}`. */
function cgiError(res: Awaited<ReturnType<typeof cameraFetchJsonResult<RawConfig>>>): DetectionError | null {
  if (!res.ok) return 'unreachable';
  return res.data.error === 'false' ? null : 'rejected';
}

export async function writeDetection(base: string, patch: DetectionPatch): Promise<DetectionResult> {
  // Primera lectura: confirma que es yi-hack antes de mandarle nada.
  const before = await readDetection(base);
  if (!before.ok) return before;

  const conf = toConfig(patch);
  const query = Object.entries(conf)
    .map(([key, value]) => `${key.toLowerCase()}=${value}`)
    .join('&');

  const applyError = cgiError(
    await cameraFetchJsonResult<RawConfig>(`${base}/cgi-bin/camera_settings.sh?${query}`, APPLY_TIMEOUT_MS),
  );
  if (applyError) return { ok: false, error: applyError };

  const storeError = cgiError(
    await cameraFetchJsonResult<RawConfig>(
      `${base}/cgi-bin/set_configs.sh?conf=camera`,
      READ_TIMEOUT_MS,
      conf,
    ),
  );
  if (storeError) return { ok: false, error: storeError };

  const after = await readDetection(base);
  if (!after.ok) return after;
  const matches = (Object.keys(patch) as (keyof DetectionPatch)[]).every(
    (key) => after.settings[key] === patch[key],
  );
  return matches ? after : { ok: false, error: 'rejected' };
}

/**
 * Deja la cámara grabando con cualquier movimiento. Su propia detección de
 * personas y animales no sirve: nunca avisó de una mascota y, con ella puesta, el
 * firmware ignora el resto del movimiento.
 *
 * `restored`: estaba en otro modo y se ha corregido. Aunque la configuración esté
 * bien se manda la orden en caliente, porque el firmware puede ir por su cuenta;
 * repetirla no cambia nada en la cámara.
 */
export async function keepGenericMotion(
  base: string,
): Promise<'ok' | 'restored' | DetectionError> {
  const before = await readDetection(base);
  if (!before.ok) return before.error;

  const applyError = cgiError(
    await cameraFetchJsonResult<RawConfig>(
      `${base}/cgi-bin/camera_settings.sh?motion_detection=yes`,
      APPLY_TIMEOUT_MS,
    ),
  );
  if (applyError) return applyError;
  if (before.settings.modes.includes('motion')) return 'ok';

  const storeError = cgiError(
    await cameraFetchJsonResult<RawConfig>(`${base}/cgi-bin/set_configs.sh?conf=camera`, READ_TIMEOUT_MS, {
      MOTION_DETECTION: 'yes',
      AI_HUMAN_DETECTION: 'no',
      AI_VEHICLE_DETECTION: 'no',
      AI_ANIMAL_DETECTION: 'no',
    }),
  );
  if (storeError) return storeError;

  const after = await readDetection(base);
  if (!after.ok) return after.error;
  return after.settings.modes.includes('motion') ? 'restored' : 'rejected';
}
