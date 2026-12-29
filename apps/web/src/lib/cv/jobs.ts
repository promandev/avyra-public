/**
 * Cola de generación de CV: un trabajo a la vez, en orden de llegada.
 *
 * Cada oferta es una fila de `cv_postings`; el trabajo retoma desde donde se
 * quedó según lo que ya tenga guardado (selección, PDF del CV, texto y PDF de la
 * carta), así que "reintentar" es simplemente volver a encolarla. Sin BD ni
 * Next: el almacén, el worker y el aviso se inyectan (ver `runtime.ts`).
 */

import {
  MAX_SCHEMA_BYTES,
  buildSelectionSchema,
  LETTER_SCHEMA,
  parseQuestionAnswer,
  parseSelectionAnswer,
  QUESTION_SCHEMA,
  type SelectionAnswer,
} from './answer-schema.ts';
import type { CvBank } from './bank';
import { buildFactsPrompt, FACTS_SCHEMA, FACTS_SYSTEM_PROMPT, parseFacts, type PostingFacts } from './facts.ts';
import { cvFileName, letterFileName } from './naming.ts';
import {
  buildLetterPrompt,
  buildQuestionPrompt,
  buildSelectionPrompt,
  LETTER_SYSTEM_PROMPT,
  QUESTION_SYSTEM_PROMPT,
  SELECTION_SYSTEM_PROMPT,
  type QuestionPromptInput,
} from './prompt.ts';
import { MissingTranslation, renderCvBody, renderLetterBody, UnknownId } from './render.ts';
import { validateSelection, type CvLang, type CvSelection } from './selection.ts';
import type { CvWorker, WorkerFailureCode, WorkerLock } from './worker';

/** Códigos de error que ve el dueño (la página los traduce). */
export type CvErrorCode =
  | WorkerFailureCode
  | 'no_bank'
  | 'no_posting_text'
  | 'invalid_answer'
  | 'missing_translation'
  | 'interrupted';

export type CvGeneratedKind = 'cv_pdf' | 'cv_tex' | 'letter_pdf' | 'letter_tex';

export interface GeneratedFile {
  kind: CvGeneratedKind;
  fileName: string;
  mime: string;
  bytes: Buffer;
}

export type StepFailure = { ok: false; code: CvErrorCode; detail: string };
export type JobOutcome = { ok: true } | StepFailure;

export interface CvJob {
  id: string;
  userId: string;
  title: string | null;
  company: string | null;
  location: string | null;
  url: string | null;
  postingText: string | null;
  langChoice: 'auto' | CvLang;
  selection: CvSelection | null;
  gaps: string[] | null;
  letterRequested: boolean;
  letterText: string | null;
  hasCvPdf: boolean;
  hasLetterPdf: boolean;
}

export interface SelectionRecord {
  selection: CvSelection;
  lang: CvLang;
  headlineBase: string;
  summaryBase: string;
  approach: string;
  gaps: string[];
  editorialWarnings: string[];
  bankVersion: number;
  /** Sólo se rellenan los datos de la oferta que estaban vacíos. */
  title: string | null;
  company: string | null;
  location: string | null;
}

/** Pregunta del proceso de selección, con todo lo que se sabe de su oferta. */
export interface CvQuestionJob extends Omit<QuestionPromptInput, 'bank'> {
  id: string;
  postingId: string;
  userId: string;
}

export type QuestionOutcome = { ok: true; answer: string; notes: string[]; bankVersion: number } | StepFailure;

/** Oferta con texto a la que aún le faltan los datos clave. */
export interface CvFactsJob {
  id: string;
  postingText: string;
  url: string | null;
}

export type FactsOutcome = { ok: true; facts: PostingFacts } | StepFailure;

export interface CvJobStore {
  /** Pasa la pregunta encolada más antigua a `answering` y la devuelve (o null si no hay). */
  claimNextQuestion(): Promise<CvQuestionJob | null>;
  finishQuestion(id: string, outcome: QuestionOutcome): Promise<void>;
  /** Pasa la oferta encolada más antigua a `selecting` y la devuelve (o null si no hay). */
  claimNext(): Promise<CvJob | null>;
  /** Oferta más reciente sin datos clave ni error al sacarlos (o null). No cambia su estado. */
  nextWithoutFacts(): Promise<CvFactsJob | null>;
  /** Tiene que dejar la oferta fuera de `nextWithoutFacts`, salvo que su texto haya cambiado. */
  saveFacts(job: CvFactsJob, outcome: FactsOutcome): Promise<void>;
  setStatus(id: string, status: 'selecting' | 'rendering'): Promise<void>;
  currentBank(userId: string): Promise<{ version: number; bank: CvBank } | null>;
  saveSelection(id: string, record: SelectionRecord): Promise<void>;
  /** Sustituye los ficheros de ese tipo (CV o carta) por los nuevos. */
  saveCvRender(id: string, data: { lang: CvLang; bankVersion: number }, files: GeneratedFile[]): Promise<void>;
  saveLetter(id: string, text: string, files: GeneratedFile[]): Promise<void>;
  finish(id: string, outcome: JobOutcome): Promise<void>;
  /** Al arrancar: lo que quedó a medias por un reinicio pasa a `failed` (`interrupted`). */
  failInterrupted(): Promise<number>;
}

export interface CvJobDeps {
  store: CvJobStore;
  worker: CvWorker;
  lock: WorkerLock;
  now?: () => Date;
  /** Espera entre intentos cuando el worker está ocupado (tests: 0). */
  sleep?: (ms: number) => Promise<void>;
  notify?: (job: CvJob, outcome: JobOutcome) => Promise<void>;
  notifyQuestion?: (job: CvQuestionJob, outcome: QuestionOutcome) => Promise<void>;
  log?: (message: string) => void;
}

const BUSY_RETRY_MS = 10_000;
// Un proceso que quedó vivo en el worker tras reiniciar la app dura como mucho
// 300 s: se espera algo más antes de rendirse.
const BUSY_RETRIES = 36;
const MAX_DETAIL = 2_000;

function fail(code: CvErrorCode, detail: string): StepFailure {
  return { ok: false, code, detail: detail.slice(0, MAX_DETAIL) };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Llama al worker con el candado tomado; si está ocupado por otro proceso, espera y repite. */
async function callWorker<T extends { ok: boolean; code?: string }>(deps: CvJobDeps, fn: () => Promise<T>): Promise<T> {
  const sleep = deps.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    const result = await deps.lock.run(fn);
    if (result.ok || result.code !== 'busy' || attempt >= BUSY_RETRIES) return result;
    await sleep(BUSY_RETRY_MS);
  }
}

/** Cuerpo LaTeX → PDF y `.tex` del CV, con los nombres del kit local. */
export async function renderCvFiles(
  worker: Pick<CvWorker, 'compile'>,
  bank: CvBank,
  selection: CvSelection,
  year: number,
): Promise<{ ok: true; files: GeneratedFile[]; lang: CvLang } | StepFailure> {
  let body: string;
  try {
    body = renderCvBody(bank, selection);
  } catch (err) {
    if (err instanceof MissingTranslation) return fail('missing_translation', err.key);
    if (err instanceof UnknownId) return fail('invalid_answer', err.message);
    throw err;
  }
  const res = await worker.compile({ kind: 'cv', body });
  if (!res.ok) return fail(res.code, res.code === 'compile_error' ? (res.log ?? res.message) : res.message);
  const lang = selection.lang ?? 'en';
  return {
    ok: true,
    lang,
    files: [
      { kind: 'cv_pdf', fileName: cvFileName(bank.meta.name, lang, year), mime: 'application/pdf', bytes: res.pdf },
      { kind: 'cv_tex', fileName: cvFileName(bank.meta.name, lang, year, 'tex'), mime: 'application/x-tex', bytes: Buffer.from(res.tex, 'utf8') },
    ],
  };
}

export async function renderLetterFiles(
  worker: Pick<CvWorker, 'compile'>,
  bank: CvBank,
  text: string,
  lang: CvLang,
  year: number,
): Promise<{ ok: true; files: GeneratedFile[] } | StepFailure> {
  const res = await worker.compile({ kind: 'letter', body: renderLetterBody(bank, text, lang) });
  if (!res.ok) return fail(res.code, res.code === 'compile_error' ? (res.log ?? res.message) : res.message);
  return {
    ok: true,
    files: [
      { kind: 'letter_pdf', fileName: letterFileName(bank.meta.name, lang, year), mime: 'application/pdf', bytes: res.pdf },
      { kind: 'letter_tex', fileName: letterFileName(bank.meta.name, lang, year, 'tex'), mime: 'application/x-tex', bytes: Buffer.from(res.tex, 'utf8') },
    ],
  };
}

/** Pide la selección al modelo y la valida contra el banco; un reintento con los errores. */
async function selectFromBank(job: CvJob, bank: CvBank, deps: CvJobDeps): Promise<{ ok: true; answer: SelectionAnswer } | StepFailure> {
  const schema = buildSelectionSchema(bank, job.langChoice);
  if (JSON.stringify(schema).length > MAX_SCHEMA_BYTES) {
    return fail('failed', `The answer schema for this bank is larger than ${MAX_SCHEMA_BYTES} bytes`);
  }
  let retry: { previousAnswer: unknown; errors: string[] } | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = buildSelectionPrompt({
      bank,
      postingText: job.postingText ?? '',
      url: job.url,
      langChoice: job.langChoice,
      retry,
    });
    const res = await callWorker(deps, () => deps.worker.claude({ system: SELECTION_SYSTEM_PROMPT, prompt, schema }));
    if (!res.ok) {
      if (res.code === 'invalid_output' && attempt === 1) {
        retry = { previousAnswer: null, errors: [res.message] };
        continue;
      }
      return fail(res.code, res.message);
    }
    const parsed = parseSelectionAnswer(bank, res.output);
    const errors = 'errors' in parsed ? parsed.errors : validateSelection(bank, parsed.answer.selection);
    if (!('errors' in parsed) && job.langChoice !== 'auto' && parsed.answer.selection.lang !== job.langChoice) {
      errors.push(`selection.lang must be "${job.langChoice}"`);
    }
    if (errors.length === 0 && 'answer' in parsed) return { ok: true, answer: parsed.answer };
    deps.log?.(`[cv] answer ${attempt} for ${job.id} rejected: ${errors.join('; ')}`);
    if (attempt === 2) return fail('invalid_answer', errors.join('\n'));
    retry = { previousAnswer: res.output, errors };
  }
  return fail('invalid_answer', 'No valid answer');
}

async function writeLetter(job: CvJob, bank: CvBank, selection: CvSelection, gaps: string[], deps: CvJobDeps): Promise<{ ok: true; text: string } | StepFailure> {
  const prompt = buildLetterPrompt({ bank, selection, postingText: job.postingText ?? '', url: job.url, gaps });
  const res = await callWorker(deps, () => deps.worker.claude({ system: LETTER_SYSTEM_PROMPT, prompt, schema: LETTER_SCHEMA }));
  if (!res.ok) return fail(res.code, res.message);
  const letter = (res.output as { letter?: unknown } | null)?.letter;
  if (typeof letter !== 'string' || !letter.trim()) return fail('invalid_output', 'The answer has no letter text');
  return { ok: true, text: letter.trim() };
}

/** Ejecuta un trabajo ya reclamado. Nunca lanza: devuelve el resultado final. */
export async function runCvJob(job: CvJob, deps: CvJobDeps): Promise<JobOutcome> {
  const { store } = deps;
  const year = (deps.now?.() ?? new Date()).getFullYear();
  try {
    const current = await store.currentBank(job.userId);
    if (!current) return fail('no_bank', 'There is no content bank yet');
    const { bank, version } = current;

    let selection = job.selection;
    let gaps = job.gaps ?? [];
    let freshSelection = false;
    if (!selection) {
      if (!job.postingText?.trim()) return fail('no_posting_text', 'The posting has no text');
      const picked = await selectFromBank(job, bank, deps);
      if (!picked.ok) return picked;
      const { answer } = picked;
      selection = answer.selection;
      gaps = answer.gaps;
      freshSelection = true;
      // Lo que el dueño escribió manda; el modelo sólo rellena huecos. Se
      // actualiza también `job` para que el aviso final lleve puesto y empresa.
      job.title = job.title || answer.posting.title || null;
      job.company = job.company || answer.posting.company || null;
      job.location = job.location || answer.posting.location || null;
      await store.saveSelection(job.id, {
        selection,
        lang: selection.lang ?? 'en',
        headlineBase: answer.headlineBase,
        summaryBase: answer.summaryBase,
        approach: answer.approach,
        gaps: answer.gaps,
        editorialWarnings: answer.editorialWarnings,
        bankVersion: version,
        title: job.title,
        company: job.company,
        location: job.location,
      });
    }

    if (freshSelection || !job.hasCvPdf) {
      await store.setStatus(job.id, 'rendering');
      const sel = selection;
      const rendered = await callWorker(deps, () => renderCvFiles(deps.worker, bank, sel, year));
      if (!rendered.ok) return rendered;
      await store.saveCvRender(job.id, { lang: rendered.lang, bankVersion: version }, rendered.files);
    }

    if (job.letterRequested && (freshSelection || !job.hasLetterPdf)) {
      let text = freshSelection ? null : job.letterText;
      if (!text) {
        await store.setStatus(job.id, 'selecting');
        const letter = await writeLetter(job, bank, selection, gaps, deps);
        if (!letter.ok) return { ...letter, detail: `Cover letter: ${letter.detail}` };
        text = letter.text;
      }
      await store.setStatus(job.id, 'rendering');
      const letterText = text;
      const lang = selection.lang ?? 'en';
      const rendered = await callWorker(deps, () => renderLetterFiles(deps.worker, bank, letterText, lang, year));
      if (!rendered.ok) return { ...rendered, detail: `Cover letter: ${rendered.detail}` };
      await store.saveLetter(job.id, letterText, rendered.files);
    }
    return { ok: true };
  } catch (err) {
    return fail('failed', err instanceof Error ? err.message : String(err));
  }
}

/** Contesta una pregunta ya reclamada. Nunca lanza y no toca la oferta. */
export async function runCvQuestion(job: CvQuestionJob, deps: CvJobDeps): Promise<QuestionOutcome> {
  try {
    const current = await deps.store.currentBank(job.userId);
    if (!current) return fail('no_bank', 'There is no content bank yet');
    const prompt = buildQuestionPrompt({ bank: current.bank, question: job.question, posting: job.posting, history: job.history });
    const res = await callWorker(deps, () => deps.worker.claude({ system: QUESTION_SYSTEM_PROMPT, prompt, schema: QUESTION_SCHEMA }));
    if (!res.ok) return fail(res.code, res.message);
    const parsed = parseQuestionAnswer(res.output);
    if (!parsed) return fail('invalid_output', 'The answer has no text');
    return { ok: true, ...parsed, bankVersion: current.version };
  } catch (err) {
    return fail('failed', err instanceof Error ? err.message : String(err));
  }
}

/** Saca los datos clave de una oferta. Nunca lanza y no toca ni su estado ni su CV. */
export async function runCvFacts(job: CvFactsJob, deps: CvJobDeps): Promise<FactsOutcome> {
  try {
    const prompt = buildFactsPrompt(job.postingText, job.url);
    const res = await callWorker(deps, () => deps.worker.claude({ system: FACTS_SYSTEM_PROMPT, prompt, schema: FACTS_SCHEMA }));
    if (!res.ok) return fail(res.code, res.message);
    const facts = parseFacts(res.output);
    return facts ? { ok: true, facts } : fail('invalid_output', 'The answer has no key facts');
  } catch (err) {
    return fail('failed', err instanceof Error ? err.message : String(err));
  }
}

export function cvQuestionNotification(job: Pick<CvQuestionJob, 'id' | 'postingId' | 'question'>, outcome: QuestionOutcome) {
  const question = job.question.length > 120 ? `${job.question.slice(0, 117)}…` : job.question;
  return {
    title: outcome.ok ? '💬 Respuesta lista' : '⚠️ No se pudo contestar la pregunta',
    body: outcome.ok ? question : `${question}: ${outcome.code}`,
    url: `/dashboard/cv/${job.postingId}`,
    tag: `cv-question-${job.id}`,
  };
}

/** Texto del aviso al terminar (los avisos de la app van en español). */
export function cvNotification(job: Pick<CvJob, 'id' | 'title' | 'company'>, outcome: JobOutcome) {
  const what = [job.title, job.company].filter(Boolean).join(' · ') || 'la oferta';
  return {
    title: outcome.ok ? '📄 CV listo' : '⚠️ No se pudo generar el CV',
    body: outcome.ok ? what : `${what}: ${outcome.code}`,
    url: `/dashboard/cv/${job.id}`,
    tag: `cv-${job.id}`,
  };
}

export interface CvQueue {
  /** Arranca la cola si está parada; si ya corre, le pide otra vuelta al acabar. */
  kick(): Promise<void>;
  /** Al arrancar la app: marca los trabajos interrumpidos y procesa lo encolado. */
  start(): Promise<void>;
  readonly running: boolean;
}

export function createCvQueue(deps: CvJobDeps): CvQueue {
  let running = false;
  let again = false;
  let current: Promise<void> = Promise.resolve();

  async function tellOwner(send: Promise<void> | undefined) {
    try {
      await send;
    } catch (err) {
      deps.log?.(`[cv] notify failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function drain() {
    do {
      again = false;
      for (;;) {
        // Las preguntas van primero: suele haber alguien rellenando un formulario.
        const question = await deps.store.claimNextQuestion();
        if (question) {
          const outcome = await runCvQuestion(question, deps);
          await deps.store.finishQuestion(question.id, outcome);
          if (!outcome.ok) deps.log?.(`[cv] question ${question.id} failed: ${outcome.code} ${outcome.detail.slice(0, 200)}`);
          await tellOwner(deps.notifyQuestion?.(question, outcome));
          continue;
        }
        const job = await deps.store.claimNext();
        if (!job) {
          // Los datos clave, cuando no queda nada que alguien esté esperando.
          const pending = await deps.store.nextWithoutFacts();
          if (!pending) break;
          const outcome = await runCvFacts(pending, deps);
          await deps.store.saveFacts(pending, outcome);
          if (!outcome.ok) deps.log?.(`[cv] facts of ${pending.id} failed: ${outcome.code} ${outcome.detail.slice(0, 200)}`);
          continue;
        }
        const outcome = await runCvJob(job, deps);
        await deps.store.finish(job.id, outcome);
        if (!outcome.ok) deps.log?.(`[cv] ${job.id} failed: ${outcome.code} ${outcome.detail.slice(0, 200)}`);
        await tellOwner(deps.notify?.(job, outcome));
      }
    } while (again);
  }

  const queue: CvQueue = {
    get running() {
      return running;
    },
    kick() {
      if (running) {
        again = true;
        return current;
      }
      running = true;
      current = drain()
        .catch((err) => deps.log?.(`[cv] queue error: ${err instanceof Error ? err.message : String(err)}`))
        .finally(() => {
          running = false;
        });
      return current;
    },
    async start() {
      const interrupted = await deps.store.failInterrupted();
      if (interrupted) deps.log?.(`[cv] ${interrupted} interrupted job(s) marked as failed`);
      await queue.kick();
    },
  };
  return queue;
}
