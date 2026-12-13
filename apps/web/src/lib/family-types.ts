/**
 * Tipos y constantes de la sección Familia. Sin dependencias del servidor: los
 * usan tanto la lógica pura (con tests) como las pantallas y el kiosco.
 */

export const EVENT_CATEGORIES = ['medical', 'school', 'visit', 'event', 'other'] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

// Sólo emoji que existan en iOS 12 (Unicode 11 o anterior): uno más nuevo sale
// como un cuadrado en el iPad del kiosco.
export const CATEGORY_EMOJI: Record<EventCategory, string> = {
  medical: '🏥',
  school: '🎒',
  visit: '👋',
  event: '🎉',
  other: '📌',
};

export const MEMBER_KINDS = ['adult', 'child'] as const;
export type MemberKind = (typeof MEMBER_KINDS)[number];

/** Paleta cerrada de colores de persona. El kiosco los pinta como puntos. */
export const MEMBER_COLORS = [
  '#E5484D',
  '#F76B15',
  '#E5A00D',
  '#30A46C',
  '#12A594',
  '#0091FF',
  '#6E56CF',
  '#D6409F',
] as const;

/** Color de lo que es de toda la familia o no tiene dueño. */
export const FAMILY_COLOR = '#8B8D98';

/** Sólo emoji de iOS 12 (Unicode 11 o anterior): se ven igual en el iPad del kiosco. */
export const MEMBER_EMOJIS = ['👨', '👩', '🧒', '👧', '👦', '👶', '👴', '👵', '🐶', '🐱', '🦊', '🐻', '🐼', '🐰', '🦁', '🐸', '🦄', '🐵'] as const;
export const TASK_EMOJIS = ['🗑️', '🍽️', '🛏️', '🧹', '🧺', '🎒', '📚', '✏️', '🦷', '🚿', '🐶', '🐱', '🌱', '🛒', '🎹', '⚽', '🏊', '💊'] as const;

/** Los de las tareas y unos cuantos más, todos de Unicode 11 o anterior. */
export const CHALLENGE_EMOJIS = [...TASK_EMOJIS, '🧸', '👕', '🥦', '🧼', '😴'] as const;

export const NOTE_COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const NOTE_MAX_LENGTH = 280;

export const REMIND_OPTIONS = [15, 60, 1440] as const;
export type RemindMinutes = (typeof REMIND_OPTIONS)[number];

export const TASK_SCHEDULES = ['once', 'daily', 'weekly'] as const;
export type TaskSchedule = (typeof TASK_SCHEDULES)[number];

/** Semana que empieza en lunes: 0 = lunes … 6 = domingo. */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export type AgendaSource = 'event' | 'birthday' | 'calendar' | 'match';

/** Una línea de la agenda, venga de donde venga. */
export interface AgendaEntry {
  /** Clave estable para pintar y para deshacer (fuente + id + ocurrencia). */
  key: string;
  source: AgendaSource;
  /** Id del evento, de la persona, del calendario… según la fuente. */
  sourceId: string;
  title: string;
  category: EventCategory | null;
  allDay: boolean;
  /** Día de Madrid en el que se pinta esta línea. */
  day: string;
  /** Primer y último día del evento (distintos si dura varios días). */
  startDay: string;
  endDay: string;
  start: Date | null;
  end: Date | null;
  /** Vacío = toda la familia. */
  memberIds: string[];
  color: string;
  readOnly: boolean;
  location: string | null;
  recurring: boolean;
  /** Se añadió desde una pantalla: desde ella se puede borrar. */
  removable?: boolean;
  /** Edad que cumple, sólo en cumpleaños. */
  age?: number;
  /** Datos del partido, sólo en `match`. */
  match?: MatchInfo;
}

export interface MatchInfo {
  home: string;
  away: string;
  /** Si el equipo seguido juega en casa. */
  followedIsHome: boolean;
  followedName: string;
  /** Liga, Copa, Champions… */
  competition: string;
  venue: string | null;
  postponed: boolean;
  /** Sin hora en el feed: se muestra «hora por confirmar». */
  timeTbc: boolean;
  scoreHome: number | null;
  scoreAway: number | null;
}

/** Quién hace un cambio: un miembro con sesión o una pantalla de kiosco. */
export type FamilyActor =
  | { kind: 'user'; userId: string }
  | { kind: 'kiosk'; deviceId: string; name: string };
