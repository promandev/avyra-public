/**
 * Qué detecciones de cámara merecen un aviso push.
 *
 * Con gatos en casa, avisar de cada "movimiento" es ruido: la cámara lo
 * dispara a todas horas. Las cámaras Yi saben clasificar en el propio aparato
 * (persona / animal) y el demonio de eventos añade el sonido, así que:
 *
 *  - persona  → avisa.
 *  - animal   → nunca avisa (queda registrado en el historial).
 *  - sonido   → avisa, salvo que forme parte de un episodio con mascota y sin
 *               persona (el gato maullando delante de la cámara).
 *  - Como mucho un aviso de cada tipo por episodio: la cámara repite la misma
 *    detección cada 30 s mientras dura.
 *  - movimiento → solo si el episodio no está ya clasificado. El "movimiento"
 *               llega cuando aparece un clip nuevo en la SD, uno o dos minutos
 *               después de la detección que lo provocó: si esa detección fue una
 *               persona o un sonido ya se avisó, y si fue un animal no se avisa.
 *               Solo un movimiento sin clasificar (cámara sin IA) avisa.
 *
 * Un episodio es la cadena de detecciones de la misma cámara separadas como
 * mucho EPISODE_GAP_MS entre sí, contando hacia atrás desde la actual: un gato
 * que pasea diez minutos genera clips seguidos, y todos son del mismo gato.
 */

export type CameraDetectionType = 'motion' | 'sound' | 'human' | 'animal';

export interface PastDetection {
  type: string;
  occurredAt: Date;
}

export const EPISODE_GAP_MS = 3 * 60_000;
/** Hasta dónde se mira hacia atrás como máximo para reconstruir el episodio. */
export const EPISODE_LOOKBACK_MS = 30 * 60_000;

export interface AlertDecision {
  notify: boolean;
  reason: string;
}

/**
 * @param history detecciones anteriores de la misma cámara (cualquier orden),
 *                sin incluir la actual.
 */
export function decideCameraAlert(
  type: CameraDetectionType,
  history: PastDetection[],
  now: Date,
): AlertDecision {
  if (type === 'animal') return { notify: false, reason: 'mascota: no se avisa' };

  const episode = new Set<string>();
  let cursor = now.getTime();
  const sorted = [...history].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  for (const d of sorted) {
    const at = d.occurredAt.getTime();
    if (at > now.getTime()) continue;
    if (cursor - at > EPISODE_GAP_MS) break;
    episode.add(d.type);
    cursor = at;
  }

  // Un aviso por tipo y episodio: una persona que sigue delante de la cámara,
  // o un ruido largo, se detectan cada 30 s y no deben sonar cada 30 s.
  if (type === 'human') {
    if (episode.has('human')) return { notify: false, reason: 'persona ya avisada en este episodio' };
    return { notify: true, reason: 'persona' };
  }

  if (type === 'sound') {
    if (episode.has('animal') && !episode.has('human')) {
      return { notify: false, reason: 'sonido durante una mascota' };
    }
    if (episode.has('sound')) return { notify: false, reason: 'sonido ya avisado en este episodio' };
    return { notify: true, reason: 'sonido' };
  }

  // motion
  if (episode.has('human')) return { notify: false, reason: 'clip de una persona ya avisada' };
  if (episode.has('animal')) return { notify: false, reason: 'clip de una mascota' };
  if (episode.has('sound')) return { notify: false, reason: 'clip de un sonido ya avisado' };
  if (episode.has('motion')) return { notify: false, reason: 'movimiento ya avisado en este episodio' };
  return { notify: true, reason: 'movimiento sin clasificar' };
}
