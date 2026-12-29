/**
 * Cola de clips por examinar: qué ha pasado en cada movimiento de una cámara.
 *
 * El webhook de la cámara guarda una fila pendiente y contesta al momento. Aquí
 * se busca el clip en la SD, se examina y sólo entonces se decide el aviso. Si no
 * se consigue en EXPIRE_MS, la fila se queda como movimiento sin identificar y
 * avisa como tal: que falle el reconocimiento nunca puede callar un movimiento.
 *
 * La cola vive en la base de datos, así que sobrevive a un reinicio. Sólo se
 * examina un clip a la vez, del más antiguo al más nuevo: el aviso depende de lo
 * que se haya visto antes en el mismo episodio.
 *
 * Sin imports `@/` ni APIs de Next: lo cargan los tests de `node --test`.
 */
import {
  decideCameraAlert,
  episodeTypes,
  EPISODE_LOOKBACK_MS,
  type AlertDecision,
  type CameraDetectionType,
  type MotionNote,
  type PastDetection,
} from './camera-alert-policy.ts';

export const EXPIRE_MS = 3 * 60_000;
/** La cámara avisa cada minuto: un clip más viejo que esto no es el del aviso. */
const CLIP_WINDOW_MS = 5 * 60_000;
/** Un clip acabado hace menos que esto aún puede traerlo el aviso de la cámara. */
const RESCUE_GRACE_MS = 2 * 60_000;
/** Los que caben en una vuelta sin que caduquen esperando; el resto, en la siguiente. */
const RESCUE_MAX = 8;
/** Con más de estos esperando, se sueltan los de una persona ya avisada. */
const CROWDED = 10;

export interface ClipFile {
  /** `<carpeta>/<fichero>`, tal como está en la SD. */
  ref: string;
  start: Date;
  end: Date;
}

export interface PendingClip {
  id: string;
  deviceId: string;
  occurredAt: Date;
  queuedAt: Date;
  clipRef: string | null;
}

export interface Recognized {
  person: boolean;
  pet: boolean;
  /** La cámara cambió entre infrarrojo y color, y no se movió nada más. */
  light?: boolean;
  /** No se movió nada en todo el clip. */
  still?: boolean;
  /** Y además el brillo de la imagen fue el mismo todo el rato. */
  steady?: boolean;
}

/** Clips sin nadie que se guardan aparte: no avisan ni cuentan como movimiento. */
export type QuietClip = 'light' | 'still';

/** `retry`: puede salir a la próxima. `bad`: este clip no se podrá leer nunca. */
export type ClassifyResult = { ok: true; seen: Recognized } | { ok: false; retry: boolean; error: string };

export interface ClipQueueDeps {
  now(): Date;
  /** Filas pendientes, la más antigua primero. */
  pending(): Promise<PendingClip[]>;
  /** Clips de esas carpetas de hora, o `null` si la cámara no contesta a todas. */
  listClips(deviceId: string, dirnames: string[]): Promise<ClipFile[] | null>;
  /** De esos clips, los que ya tienen su fila. */
  known(deviceId: string, refs: string[]): Promise<Set<string>>;
  assign(id: string, clip: ClipFile): Promise<void>;
  add(from: PendingClip, clip: ClipFile): Promise<void>;
  discard(id: string): Promise<void>;
  /** Fila pendiente para un clip del que la cámara no avisó. */
  rescue(deviceId: string, clip: ClipFile): Promise<void>;
  classify(deviceId: string, clipRef: string): Promise<ClassifyResult>;
  /** ¿Está amaneciendo o anocheciendo en casa? `false` si no se sabe. */
  twilight(deviceId: string, at: Date): Promise<boolean>;
  /** Cierra la fila sólo si seguía pendiente; `false` si otro se adelantó. */
  finish(id: string, type: CameraDetectionType, seen: Recognized | null, quiet: QuietClip | null): Promise<boolean>;
  /** Detecciones ya cerradas de esa cámara desde esa hora. */
  history(deviceId: string, since: Date, exceptId: string): Promise<PastDetection[]>;
  alert(row: PendingClip, type: CameraDetectionType, decision: AlertDecision): Promise<void>;
  problem(deviceId: string, message: string): void;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Carpeta de la SD de esa hora. El reloj de las cámaras va en UTC. */
export function hourDir(date: Date): string {
  return `${date.getUTCFullYear()}Y${pad(date.getUTCMonth() + 1)}M${pad(date.getUTCDate())}D${pad(date.getUTCHours())}H`;
}

/** `2026Y12M28D19H/E130M05S42.mp4` → minuto 30, segundo 5, 42 segundos. */
export function parseClipRef(ref: string): ClipFile | null {
  const m = /^(\d{4})Y(\d{2})M(\d{2})D(\d{2})H\/E\d(\d{2})M(\d{2})S(\d{2})\.mp4$/.exec(ref);
  if (!m) return null;
  const [year, month, day, hour, minute, second, seconds] = m.slice(1).map(Number) as [
    number, number, number, number, number, number, number,
  ];
  const start = Date.UTC(year, month - 1, day, hour, minute, second);
  return { ref, start: new Date(start), end: new Date(start + seconds * 1000) };
}

/** Le pone clip a la fila. `false` si todavía no se puede. */
async function findClip(row: PendingClip, deps: ClipQueueDeps): Promise<ClipFile | null | 'gone'> {
  const from = new Date(row.queuedAt.getTime() - CLIP_WINDOW_MS);
  // Un clip está en la carpeta de la hora en que empezó: puede ser la anterior.
  const dirs = [...new Set([hourDir(new Date(from.getTime() - 60_000)), hourDir(row.queuedAt), hourDir(deps.now())])];
  const listed = await deps.listClips(row.deviceId, dirs);
  if (!listed) {
    deps.problem(row.deviceId, 'La cámara no contesta al buscar el clip');
    return null;
  }
  const recent = listed
    .filter((c) => c.end.getTime() >= from.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (recent.length === 0) return null;

  const known = await deps.known(row.deviceId, recent.map((c) => c.ref));
  const [first, ...others] = recent.filter((c) => !known.has(c.ref));
  if (!first) {
    // Otro aviso ya se llevó los clips de éste: sobra la fila, no el movimiento.
    await deps.discard(row.id);
    return 'gone';
  }
  await deps.assign(row.id, first);
  for (const clip of others) await deps.add(row, clip);
  return first;
}

async function close(row: PendingClip, seen: Recognized | null, deps: ClipQueueDeps): Promise<void> {
  const type: CameraDetectionType = seen?.person ? 'human' : seen?.pet ? 'animal' : 'motion';
  // El final del clip: un ruido durante la grabación es del mismo episodio.
  const clip = row.clipRef ? parseClipRef(row.clipRef) : null;
  const at = clip?.end ?? row.occurredAt;
  const start = clip?.start ?? at;
  const history = await deps.history(row.deviceId, new Date(at.getTime() - EPISODE_LOOKBACK_MS), row.id);
  let note: MotionNote = null;
  if (type === 'motion' && seen?.light) {
    // Encender una lámpara de noche hace lo mismo, y con la casa vacía hay que avisar.
    if (await deps.twilight(row.deviceId, at)) note = 'light';
  } else if (type === 'motion' && seen?.still) {
    note = seen.steady ? 'still' : 'dimming';
  }
  const decision = decideCameraAlert(type, history, at, note, start);
  const afterLight = note === 'dimming' && episodeTypes(history, at, start).has('light');
  const quiet = note === 'light' || afterLight ? 'light' : note === 'still' ? 'still' : null;
  if (!(await deps.finish(row.id, type, seen, quiet))) return;
  await deps.alert(row, type, decision);
}

/** Cierra lo que lleva demasiado esperando. Va aparte: un clip lento no la retrasa. */
export async function expireClips(deps: ClipQueueDeps): Promise<void> {
  for (const row of await deps.pending()) {
    if (deps.now().getTime() - row.queuedAt.getTime() < EXPIRE_MS) continue;
    deps.problem(row.deviceId, 'Clip sin examinar a tiempo: queda como movimiento');
    await close(row, null, deps);
  }
}

/**
 * Clips de la última hora que nadie ha apuntado: la cámara avisa una sola vez, y si
 * ese aviso se pierde el clip no llegaría nunca. Devuelve cuántos ha encontrado.
 */
export async function rescueClips(deviceIds: string[], deps: ClipQueueDeps): Promise<number> {
  const now = deps.now().getTime();
  let found = 0;
  for (const deviceId of deviceIds) {
    // Una cámara desenchufada es normal: se deja para la próxima, sin apuntar un fallo.
    const listed = await deps.listClips(deviceId, [hourDir(new Date(now - 60 * 60_000)), hourDir(new Date(now))]);
    const done = (listed ?? []).filter((c) => c.end.getTime() <= now - RESCUE_GRACE_MS);
    if (done.length === 0) continue;
    const known = await deps.known(deviceId, done.map((c) => c.ref));
    const lost = done.filter((c) => !known.has(c.ref)).sort((a, b) => a.start.getTime() - b.start.getTime());
    for (const clip of lost.slice(0, RESCUE_MAX - found)) {
      await deps.rescue(deviceId, clip);
      deps.problem(deviceId, `Clip recuperado, la cámara no avisó de él: ${clip.ref}`);
      found++;
    }
  }
  return found;
}

/** Examina lo pendiente hasta vaciar la cola o hasta que sólo quede lo que debe esperar. */
export async function drainClips(deps: ClipQueueDeps): Promise<void> {
  // Una cámara que falla no se reintenta en esta vuelta, pero no para a las demás.
  const waiting = new Set<string>();
  for (;;) {
    const pending = await deps.pending();
    let row = pending.find((r) => !waiting.has(r.deviceId));
    if (!row) return;

    if (!row.clipRef) {
      const clip = await findClip(row, deps);
      if (clip === null) waiting.add(row.deviceId);
      if (clip === null || clip === 'gone') continue;
      row = { ...row, clipRef: clip.ref, occurredAt: clip.start };
    }

    if (pending.length > CROWDED) {
      const { start, end } = parseClipRef(row.clipRef!) ?? { start: row.occurredAt, end: row.occurredAt };
      const past = await deps.history(row.deviceId, new Date(end.getTime() - EPISODE_LOOKBACK_MS), row.id);
      if (episodeTypes(past, end, start).has('human')) {
        await close(row, null, deps);
        continue;
      }
    }

    const result = await deps.classify(row.deviceId, row.clipRef!);
    if (result.ok) {
      await close(row, result.seen, deps);
    } else {
      deps.problem(row.deviceId, result.error);
      if (result.retry) waiting.add(row.deviceId);
      else await close(row, null, deps);
    }
  }
}
