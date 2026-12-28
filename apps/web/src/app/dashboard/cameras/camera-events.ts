/**
 * Tipos y cálculo puro de la lista de eventos del modal de cámara.
 *
 * Hay dos fuentes que antes se mostraban por separado (y la segunda solo si la
 * primera estaba vacía, así que los sonidos sin clip no se veían nunca):
 *  - los clips de la SD, agrupados en eventos por la ruta de grabaciones, que
 *    no saben qué los provocó (la SD solo guarda vídeo);
 *  - las detecciones que la cámara envía por webhook (movimiento, sonido,
 *    persona, mascota), guardadas en BD con su hora.
 *
 * Aquí se cruzan: cada detección se asigna al clip que la contiene, que pasa a
 * llevar esas etiquetas (persona, mascota…), y las que no caen en ningún clip
 * —un sonido sin vídeo, o la SD inaccesible— quedan como entradas sueltas.
 */

export type DetectionType = 'motion' | 'sound' | 'human' | 'animal';

export const DETECTION_TYPES: readonly DetectionType[] = ['human', 'animal', 'sound', 'motion'];

export interface RecordingSegment {
  startIso: string;
  durationSec: number;
  proxyUrl: string;
  motion: boolean;
  sound: boolean;
  /** Marcada como favorita en la APK del tablet (solo lectura desde Avyra). */
  favorite?: boolean;
}

export interface RecordingEvent {
  startIso: string;
  endIso: string;
  durationSec: number;
  type: 'motion' | 'sound' | 'both' | 'recording';
  firstIndex: number;
  lastIndex: number;
}

/** Detección guardada en BD (webhook de la cámara). */
export interface MotionEventEntry {
  id: string;
  occurredAt: string; // ISO 8601
  type: DetectionType;
  /** Con una persona y una mascota el tipo es `human`: el icono de la mascota sale de aquí. */
  hasPet?: boolean;
  clipUrl?: string; // Avyra proxy URL to the event clip (tablet APK only)
}

export type EventItem =
  | {
      kind: 'clip';
      key: string;
      startMs: number;
      event: RecordingEvent;
      /** Qué lo provocó; sin detecciones asociadas se asume movimiento. */
      tags: DetectionType[];
    }
  | {
      kind: 'detection';
      key: string;
      startMs: number;
      detection: MotionEventEntry;
    };

/**
 * Margen para asociar una detección a un clip. Las de sonido/persona/mascota
 * llegan al instante, pero el "movimiento" lo envía webhook.sh cuando el clip
 * ya está en la SD: hasta ~2 min después de que empezara (clip de 60 s + cron
 * de cada minuto).
 */
const BEFORE_MS = 60_000;
const AFTER_MS = 150_000;

/** Prioridad para el color de un evento con varias etiquetas. */
export function primaryTag(tags: DetectionType[]): DetectionType {
  for (const t of DETECTION_TYPES) if (tags.includes(t)) return t;
  return 'motion';
}

export function detectionTags(d: MotionEventEntry): DetectionType[] {
  return d.hasPet && d.type !== 'animal' ? [d.type, 'animal'] : [d.type];
}

export function buildEventItems(
  events: RecordingEvent[],
  detections: MotionEventEntry[],
): EventItem[] {
  const ranges = events.map((e) => ({
    start: Date.parse(e.startIso),
    end: Date.parse(e.endIso),
  }));
  const tagsByEvent = events.map(() => new Set<DetectionType>());
  const loose: MotionEventEntry[] = [];

  for (const d of detections) {
    const at = Date.parse(d.occurredAt);
    let best = -1;
    let bestDist = Infinity;
    ranges.forEach((r, i) => {
      if (at < r.start - BEFORE_MS || at > r.end + AFTER_MS) return;
      const dist = at < r.start ? r.start - at : at > r.end ? at - r.end : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    if (best >= 0) for (const tag of detectionTags(d)) tagsByEvent[best]!.add(tag);
    else loose.push(d);
  }

  const items: EventItem[] = events.map((event, i) => {
    const tags = DETECTION_TYPES.filter((t) => tagsByEvent[i]!.has(t));
    return {
      kind: 'clip',
      key: `clip-${event.firstIndex}`,
      startMs: ranges[i]!.start,
      event,
      tags: tags.length > 0 ? tags : ['motion'],
    };
  });
  for (const d of loose) {
    items.push({ kind: 'detection', key: `det-${d.id}`, startMs: Date.parse(d.occurredAt), detection: d });
  }
  return items.sort((a, b) => b.startMs - a.startMs);
}

export function itemMatchesFilter(item: EventItem, filter: DetectionType | 'all'): boolean {
  if (filter === 'all') return true;
  return item.kind === 'clip' ? item.tags.includes(filter) : detectionTags(item.detection).includes(filter);
}
