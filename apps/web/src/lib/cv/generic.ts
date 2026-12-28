import type { CvBank } from './bank';
import { cvFileName } from './naming.ts';
import { renderCvFiles, type CvErrorCode, type GeneratedFile } from './jobs.ts';
import { pruneSelection, selectedBulletCount, validateSelection, type CvLang, type CvSelection } from './selection.ts';
import type { CvWorker, WorkerLock } from './worker';

/**
 * CV genérico: el que no se adapta a ninguna empresa. Se rehace, sin modelo,
 * cuando el guardado no salió del banco actual; si no, se sirve tal cual.
 *
 * Sin dependencias de Next ni de la BD: los tests le pasan un almacén falso.
 */

/** Filas de `cv_postings` que guardan la selección de cada idioma. */
export const GENERIC_SLUGS: Record<CvLang, string> = { es: 'general-es', en: 'general-en' };

export interface StoredGeneric {
  id: string;
  status: string;
  selection: CvSelection;
  bankVersion: number | null;
  pdf: { id: string; fileName: string } | null;
}

export interface GenericDeps {
  load(): Promise<StoredGeneric | null>;
  bank(): Promise<{ version: number; bank: CvBank } | null>;
  save(id: string, selection: CvSelection, bankVersion: number, files: GeneratedFile[]): Promise<void>;
  worker: Pick<CvWorker, 'compile'>;
  lock: Pick<WorkerLock, 'tryRun'>;
  year: number;
}

export type GenericResult =
  | { ok: true; fileId: string }
  | {
      ok: false;
      status: 404 | 409 | 422 | 502;
      error: CvErrorCode | 'not_found' | 'invalid_selection' | 'empty_selection';
      details?: string[] | string;
    };

const RUNNING = new Set(['queued', 'selecting', 'rendering']);

export async function ensureGenericCv(lang: CvLang, deps: GenericDeps): Promise<GenericResult> {
  const current = await deps.bank();
  if (!current) return { ok: false, status: 409, error: 'no_bank' };
  const { bank, version } = current;
  const upToDate = (cv: StoredGeneric) =>
    cv.pdf && cv.bankVersion === version && cv.pdf.fileName === cvFileName(bank.meta.name, lang, deps.year) ? cv.pdf : null;

  const stored = await deps.load();
  if (!stored) return { ok: false, status: 404, error: 'not_found' };
  if (RUNNING.has(stored.status)) return { ok: false, status: 409, error: 'busy' };
  const ready = upToDate(stored);
  if (ready) return { ok: true, fileId: ready.id };

  const attempt = await deps.lock.tryRun(async (): Promise<GenericResult> => {
    // Se relee con el candado: el editor pudo guardar otra selección entre medias.
    const cv = await deps.load();
    if (!cv) return { ok: false, status: 404, error: 'not_found' };
    const done = upToDate(cv);
    if (done) return { ok: true, fileId: done.id };
    const selection: CvSelection = { ...pruneSelection(bank, cv.selection), lang };
    const errors = validateSelection(bank, selection);
    if (errors.length) return { ok: false, status: 422, error: 'invalid_selection', details: errors };
    if (selectedBulletCount(selection) === 0) return { ok: false, status: 422, error: 'empty_selection' };
    const rendered = await renderCvFiles(deps.worker, bank, selection, deps.year);
    if (!rendered.ok) {
      const { code, detail } = rendered;
      const status = code === 'busy' ? 409 : code === 'compile_error' || code === 'missing_translation' || code === 'invalid_answer' ? 422 : 502;
      return { ok: false, status, error: code, details: detail };
    }
    await deps.save(cv.id, selection, version, rendered.files);
    const saved = await deps.load();
    return saved?.pdf ? { ok: true, fileId: saved.pdf.id } : { ok: false, status: 404, error: 'not_found' };
  });
  return attempt.ok ? attempt.value : { ok: false, status: 409, error: 'busy' };
}
