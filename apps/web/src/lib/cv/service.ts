import 'server-only';

import { ensureGenericCv, type GenericResult } from './generic';
import { renderCvFiles, renderLetterFiles, type CvErrorCode } from './jobs';
import { cvRuntime } from './runtime';
import { validateSelection, type CvLang, type CvSelection } from './selection';
import { getCurrentBank, getGenericCv, getPosting, saveRenderedCv, saveRenderedLetter } from './store';

/**
 * Lo que el dueño hace a mano sobre una oferta ya generada: volver a compilar
 * el CV con la selección editada o la carta con su texto editado. Sin modelo:
 * sólo el compilador, que tarda segundos, así que se contesta en la misma
 * petición. Si la cola está usando el worker, se contesta "ocupado" sin esperar.
 */

export type ManualResult =
  | { ok: true }
  | { ok: false; status: 400 | 404 | 409 | 422 | 502; error: CvErrorCode | 'invalid_selection' | 'not_ready' | 'not_found'; details?: string[] | string };

const RUNNING = new Set(['queued', 'selecting', 'rendering']);

export async function rerenderCv(userId: string, id: string, selection: unknown): Promise<ManualResult> {
  const posting = await getPosting(userId, id);
  if (!posting) return { ok: false, status: 404, error: 'not_found' };
  if (RUNNING.has(posting.status)) return { ok: false, status: 409, error: 'busy' };
  const current = await getCurrentBank(userId);
  if (!current) return { ok: false, status: 409, error: 'no_bank' };
  const errors = validateSelection(current.bank, selection);
  if (errors.length) return { ok: false, status: 400, error: 'invalid_selection', details: errors };
  const sel = { ...(selection as CvSelection), lang: (selection as CvSelection).lang ?? 'en' };

  const { worker, lock } = cvRuntime();
  const attempt = await lock.tryRun(() => renderCvFiles(worker, current.bank, sel, new Date().getFullYear()));
  if (!attempt.ok) return { ok: false, status: 409, error: 'busy' };
  const rendered = attempt.value;
  if (!rendered.ok) return failure(rendered.code, rendered.detail);
  await saveRenderedCv(id, sel, current.version, rendered.files);
  return { ok: true };
}

export async function compileLetter(userId: string, id: string, text: string): Promise<ManualResult> {
  const posting = await getPosting(userId, id);
  if (!posting) return { ok: false, status: 404, error: 'not_found' };
  if (RUNNING.has(posting.status)) return { ok: false, status: 409, error: 'busy' };
  if (!posting.selection) return { ok: false, status: 409, error: 'not_ready' };
  const current = await getCurrentBank(userId);
  if (!current) return { ok: false, status: 409, error: 'no_bank' };
  const lang: CvLang = (posting.lang as CvLang | null) ?? (posting.selection as CvSelection).lang ?? 'en';

  const { worker, lock } = cvRuntime();
  const attempt = await lock.tryRun(() => renderLetterFiles(worker, current.bank, text, lang, new Date().getFullYear()));
  if (!attempt.ok) return { ok: false, status: 409, error: 'busy' };
  const rendered = attempt.value;
  if (!rendered.ok) return failure(rendered.code, rendered.detail);
  await saveRenderedLetter(id, text, rendered.files);
  return { ok: true };
}

/** Deja listo el CV genérico de un idioma con el banco actual y dice qué fichero descargar. */
export function prepareGenericCv(userId: string, lang: CvLang): Promise<GenericResult> {
  const { worker, lock } = cvRuntime();
  return ensureGenericCv(lang, {
    load: () => getGenericCv(userId, lang),
    bank: () => getCurrentBank(userId),
    save: saveRenderedCv,
    worker,
    lock,
    year: new Date().getFullYear(),
  });
}

function failure(code: CvErrorCode, detail: string): ManualResult {
  if (code === 'busy') return { ok: false, status: 409, error: code };
  if (code === 'compile_error' || code === 'missing_translation' || code === 'invalid_answer') {
    return { ok: false, status: 422, error: code, details: detail };
  }
  return { ok: false, status: 502, error: code, details: detail };
}
