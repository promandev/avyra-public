import type { ApplicationMark } from '@/lib/cv/application';
import type { PostingFacts } from '@/lib/cv/facts';

/**
 * Peticiones y tipos compartidos por los componentes de la sección Currículum.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: Record<string, unknown>;
  constructor(status: number, code: string, body: Record<string, unknown>) {
    super(code);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `HTTP ${res.status}`, data);
  return data as T;
}

export const sendJson = <T,>(url: string, method: 'POST' | 'PUT' | 'PATCH', body: unknown) =>
  request<T>(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export type PostingStatus = 'queued' | 'selecting' | 'rendering' | 'ready' | 'failed';

export const isRunning = (status: PostingStatus) => status === 'queued' || status === 'selecting' || status === 'rendering';

export interface PostingSummary {
  id: string;
  slug: string;
  kind: 'posting' | 'general';
  source: 'app' | 'bookmarklet' | 'import';
  title: string | null;
  company: string | null;
  lang: 'en' | 'es' | null;
  status: PostingStatus;
  errorCode: string | null;
  createdAt: string;
  hasCvPdf: boolean;
  /** Historial de la candidatura sin las notas. */
  application: ApplicationMark[];
}

export interface PostingFile {
  id: string;
  kind: 'cv_pdf' | 'cv_tex' | 'letter_pdf' | 'letter_tex' | 'attachment';
  fileName: string;
  mime: string;
  size: number;
  createdAt: string;
}

export interface Selection {
  _comment?: string;
  lang?: 'en' | 'es';
  headline?: string;
  summary?: string;
  experience?: Record<string, Record<string, string[] | boolean | undefined> | null>;
  personalProject?: string[];
  skills?: { id: string; items?: string[] }[];
  includePreviousExperience?: boolean;
}

export interface PostingDetail {
  id: string;
  slug: string;
  kind: 'posting' | 'general';
  source: 'app' | 'bookmarklet' | 'import';
  title: string | null;
  company: string | null;
  location: string | null;
  url: string | null;
  postingText: string | null;
  langChoice: 'auto' | 'en' | 'es';
  lang: 'en' | 'es' | null;
  status: PostingStatus;
  errorCode: string | null;
  errorDetail: string | null;
  queuePosition: number | null;
  selection: Selection | null;
  headlineBase: string | null;
  summaryBase: string | null;
  approach: string | null;
  gaps: string[];
  editorialWarnings: string[];
  /** null mientras no se han sacado, si fallaron (`factsError`) o si no hay texto. */
  facts: PostingFacts | null;
  factsError: string | null;
  letterRequested: boolean;
  letterText: string | null;
  bankVersion: number | null;
  bankLabel: string | null;
  currentBankVersion: number | null;
  currentBankLabel: string | null;
  createdAt: string;
  updatedAt: string;
  files: PostingFile[];
}

export interface Question {
  id: string;
  question: string;
  status: 'queued' | 'answering' | 'ready' | 'failed';
  answer: string | null;
  notes: string[];
  errorCode: string | null;
  createdAt: string;
}

export interface BankState {
  version: number;
  label: string | null;
  raw: string | null;
  hash: string | null;
  source?: 'app' | 'pc' | 'import';
  createdAt?: string;
  warnings: { kind: 'missingEs'; id: string }[];
}

/** Lo que el editor de selección necesita del banco (se lee del JSON en el cliente). */
export interface BankBullet {
  id: string;
  text: string;
  text_es?: string;
}
export interface BankProject {
  id: string;
  client: string;
  client_es?: string;
  bullets: BankBullet[];
}
export interface BankJob {
  id: string;
  company: string;
  projects: BankProject[];
  crossProjectNote?: { text: string; text_es?: string };
}
export interface BankShape {
  meta: { name: string };
  headlineVariants: Record<string, string>;
  headlineVariants_es?: Record<string, string>;
  summaryVariants: Record<string, string>;
  summaryVariants_es?: Record<string, string>;
  experience: BankJob[];
  personalProject: { name: string; bullets: BankBullet[] };
  skillGroups: { id: string; label: string; label_es?: string; items: string[] }[];
  previousExperience?: { text: string };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Texto para leer: 16 px en el móvil. */
export const readingText = 'text-base leading-relaxed sm:text-sm sm:leading-relaxed';

export const cardClass = 'glass rounded-2xl p-4 sm:p-5';

// 16 px en el móvil: con menos, iOS amplía la página al enfocar el campo.
export const inputClass =
  'w-full min-w-0 rounded-md border border-border/60 bg-background/60 px-3 py-2 text-base sm:text-sm outline-none transition focus:border-foreground/40';

export const primaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm text-background transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';

export const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-3 py-2 text-sm transition hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50';

export const ghostButton =
  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50';
