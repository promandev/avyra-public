/**
 * Qué detecciones de cámara merecen un aviso push, y para quién.
 *
 * Las cámaras graban con cualquier movimiento y es Avyra quien mira el clip
 * (ver lib/clip-queue.ts) y dice si hay una persona, una mascota o ninguna:
 *
 *  - persona     → avisa.
 *  - mascota     → avisa sólo a quien haya encendido los avisos de mascotas.
 *  - sonido      → avisa al momento, salvo que forme parte de un episodio con
 *                  mascota y sin persona (el gato maullando delante de la cámara).
 *  - movimiento  → el clip no se ha podido identificar. Avisa sólo si el episodio
 *                  no tiene ya una persona, una mascota o un sonido.
 *  - luz         → la cámara pasó de noche a día (o al revés) y no se movió nada
 *                  más. No avisa ni cuenta como movimiento: lo que venga detrás
 *                  avisa como si esto no hubiera pasado.
 *  - quieto      → no se mueve nada en todo el clip y la luz no cambia. Igual que la
 *                  luz: se guarda, pero ni avisa ni cuenta.
 *  - Como mucho un aviso de cada tipo por episodio.
 *
 * Un episodio es la cadena de detecciones de la misma cámara con una pausa de
 * como mucho EPISODE_GAP_MS entre el final de una y el principio de la siguiente,
 * contando hacia atrás desde la actual: un gato que pasea diez minutos genera
 * clips seguidos, y todos son del mismo gato.
 */

export type CameraDetectionType = 'motion' | 'sound' | 'human' | 'animal';

/**
 * Qué tiene de particular un movimiento sin nadie: `light`, sólo cambió la luz del
 * día; `still`, no se movió nada en todo el clip; `dimming`, tampoco, pero el brillo
 * de la imagen entera sí cambió: puede ser una lámpara.
 */
export type MotionNote = 'light' | 'still' | 'dimming' | null;

export interface PastDetection {
  /** Un tipo de detección; 'light' si el clip era un cambio de luz, 'still' si nada se movía. */
  type: string;
  /** Una persona con una mascota se guarda como persona, pero el episodio tiene las dos. */
  hasPet?: boolean;
  occurredAt: Date;
  /** Final del clip. Sin clip (un sonido), la detección es un instante. */
  endedAt?: Date;
}

export const EPISODE_GAP_MS = 3 * 60_000;
/** Hasta dónde se mira hacia atrás como máximo para reconstruir el episodio. */
export const EPISODE_LOOKBACK_MS = 30 * 60_000;

export interface AlertDecision {
  notify: boolean;
  /** `pets`: sólo quien tenga encendidos los avisos de mascotas. */
  audience: 'all' | 'pets';
  reason: string;
}

const silent = (reason: string): AlertDecision => ({ notify: false, audience: 'all', reason });
const alert = (reason: string): AlertDecision => ({ notify: true, audience: 'all', reason });

/** Tipos de detección del episodio en curso, sin contar la actual, que va de `start` a `now`. */
export function episodeTypes(history: PastDetection[], now: Date, start: Date = now): Set<string> {
  const episode = new Set<string>();
  let cursor = start.getTime();
  const sorted = [...history].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  for (const d of sorted) {
    const at = d.occurredAt.getTime();
    if (at > now.getTime()) continue;
    if (cursor - (d.endedAt?.getTime() ?? at) > EPISODE_GAP_MS) break;
    episode.add(d.type);
    if (d.hasPet) episode.add('animal');
    cursor = Math.min(cursor, at);
  }
  return episode;
}

/**
 * @param history detecciones anteriores de la misma cámara (cualquier orden),
 *                sin incluir la actual ni las que aún esperan a que se mire su clip.
 * @param now     cuándo acaba la detección actual; `start`, cuándo empezó su clip.
 */
export function decideCameraAlert(
  type: CameraDetectionType,
  history: PastDetection[],
  now: Date,
  note: MotionNote = null,
  start: Date = now,
): AlertDecision {
  const episode = episodeTypes(history, now, start);

  if (type === 'human') {
    return episode.has('human') ? silent('persona ya avisada en este episodio') : alert('persona');
  }

  if (type === 'animal') {
    return episode.has('animal')
      ? silent('mascota ya avisada en este episodio')
      : { notify: true, audience: 'pets', reason: 'mascota' };
  }

  if (type === 'sound') {
    if (episode.has('animal') && !episode.has('human')) return silent('sonido durante una mascota');
    return episode.has('sound') ? silent('sonido ya avisado en este episodio') : alert('sonido');
  }

  if (episode.has('human')) return silent('clip de una persona ya avisada');
  if (episode.has('animal')) return silent('clip de una mascota');
  if (episode.has('sound')) return silent('clip de un sonido ya avisado');
  if (episode.has('motion')) return silent('movimiento ya avisado en este episodio');
  if (note === 'light') return silent('cambio de luz del día');
  if (note === 'still') return silent('no se mueve nada');
  if (note === 'dimming' && episode.has('light')) return silent('nada se mueve tras el cambio de luz');
  return alert('movimiento sin identificar');
}
