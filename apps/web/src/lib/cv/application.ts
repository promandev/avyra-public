/**
 * Seguimiento de una candidatura: estados, orden del historial y el recorrido
 * que se dibuja. Lógica pura, compartida por el servidor y la página.
 *
 * El estado no se guarda aparte: es el de la entrada más reciente, y una
 * oferta sin entradas está «sin enviar».
 */

/** Pasos del recorrido, en orden. */
export const APPLICATION_STEPS = ['sent', 'received', 'in_process', 'technical_test', 'offer'] as const;
/** Finales: cortan el recorrido donde se quedó. */
export const APPLICATION_ENDINGS = ['rejected', 'no_reply'] as const;
export const APPLICATION_STATUSES = [...APPLICATION_STEPS, ...APPLICATION_ENDINGS] as const;

export type ApplicationStep = (typeof APPLICATION_STEPS)[number];
export type ApplicationEnding = (typeof APPLICATION_ENDINGS)[number];
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export type ApplicationGroup = 'not_sent' | 'active' | 'closed' | 'archived';

/** Meses sin novedades tras los que una candidatura abierta se archiva sola. */
const ARCHIVE_AFTER_MONTHS = 2;

export const MAX_APPLICATION_NOTE_CHARS = 5000;

export interface ApplicationMark {
  id: string;
  status: ApplicationStatus;
  /** Día en que pasó, `YYYY-MM-DD`. */
  happenedOn: string;
  /** ISO 8601. Desempata dos entradas del mismo día. */
  createdAt: string;
}

export interface ApplicationEntry extends ApplicationMark {
  note: string | null;
  /** Escrita a mano o por la revisión del correo. */
  source: 'manual' | 'mail';
}

export const isApplicationStatus = (value: unknown): value is ApplicationStatus =>
  (APPLICATION_STATUSES as readonly unknown[]).includes(value);

const isEnding = (status: ApplicationStatus): status is ApplicationEnding =>
  (APPLICATION_ENDINGS as readonly string[]).includes(status);

/** El mismo día `months` meses después, o el último del mes si no existe. */
function addMonths(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, lastDay))).toISOString().slice(0, 10);
}

/**
 * Grupo de una oferta según su entrada más reciente. «Archivada» no se guarda:
 * sale de la fecha, así que una entrada nueva la devuelve a las activas.
 */
export function groupOf(current: Pick<ApplicationMark, 'status' | 'happenedOn'> | null, today: string): ApplicationGroup {
  if (current === null) return 'not_sent';
  if (isEnding(current.status)) return 'closed';
  return today >= addMonths(current.happenedOn, ARCHIVE_AFTER_MONTHS) ? 'archived' : 'active';
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** De la más reciente a la más antigua. */
export function newestFirst<T extends ApplicationMark>(entries: readonly T[]): T[] {
  return [...entries].sort(
    (a, b) => compare(b.happenedOn, a.happenedOn) || compare(b.createdAt, a.createdAt) || compare(b.id, a.id),
  );
}

export function currentMark<T extends ApplicationMark>(entries: readonly T[]): T | null {
  return newestFirst(entries)[0] ?? null;
}

export interface TrackStep {
  status: ApplicationStep;
  state: 'done' | 'current' | 'empty';
  /** Fecha de su entrada más reciente; null si no tiene. */
  date: string | null;
  /** El recorrido ha llegado hasta aquí, aunque este paso se saltara. */
  reached: boolean;
}

export interface Track {
  steps: TrackStep[];
  ending: { status: ApplicationEnding; date: string } | null;
}

export function trackOf(entries: readonly ApplicationMark[]): Track {
  const sorted = newestFirst(entries);
  const current = sorted[0] ?? null;
  const dates = APPLICATION_STEPS.map((step) => sorted.find((e) => e.status === step)?.happenedOn ?? null);
  const furthest = dates.reduce((last, date, i) => (date ? i : last), -1);
  const steps = APPLICATION_STEPS.map((status, i): TrackStep => {
    const date = dates[i] ?? null;
    return {
      status,
      state: current?.status === status ? 'current' : date ? 'done' : 'empty',
      date,
      reached: i <= furthest,
    };
  });
  if (current && isEnding(current.status)) {
    return { steps: steps.slice(0, furthest + 1), ending: { status: current.status, date: current.happenedOn } };
  }
  return { steps, ending: null };
}

export type EntryProblem = 'invalid_status' | 'invalid_date' | 'future_date' | 'note_too_long';

export interface NewApplicationEntry {
  status: ApplicationStatus;
  happenedOn: string;
  note: string | null;
}

function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01') return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Valida lo que manda el formulario. Se acepta hasta mañana en UTC: así vale
 * el «hoy» del móvil en cualquier zona horaria.
 */
export function parseEntry(input: unknown, now = new Date()): { entry: NewApplicationEntry } | { problem: EntryProblem } {
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (!isApplicationStatus(body.status)) return { problem: 'invalid_status' };
  if (typeof body.happenedOn !== 'string' || !isRealDay(body.happenedOn)) return { problem: 'invalid_date' };
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (body.happenedOn > tomorrow) return { problem: 'future_date' };
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length > MAX_APPLICATION_NOTE_CHARS) return { problem: 'note_too_long' };
  return { entry: { status: body.status, happenedOn: body.happenedOn, note: note || null } };
}
