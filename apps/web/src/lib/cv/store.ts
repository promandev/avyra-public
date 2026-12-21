import 'server-only';
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';

import { cvBankVersions, cvFiles, cvPostings, getDb, type CvFileKind, type CvPosting } from '@pradomotica/db';
import { newId } from '../id';
import { parseBank, validateBank, type BankWarning, type CvBank } from './bank';
import type { CvJob, CvJobStore, GeneratedFile, JobOutcome } from './jobs';
import { postingSlug } from './naming';
import type { CvSelection } from './selection';

/**
 * Acceso a la BD de la sección Currículum: la cola (implementa `CvJobStore`),
 * el banco versionado y las ofertas con sus ficheros. Todo filtra por usuario.
 */

const GENERATED_CV = ['cv_pdf', 'cv_tex'] as const;
const GENERATED_LETTER = ['letter_pdf', 'letter_tex'] as const;

async function fileKinds(postingId: string): Promise<Set<string>> {
  const rows = await getDb().select({ kind: cvFiles.kind }).from(cvFiles).where(eq(cvFiles.postingId, postingId));
  return new Set(rows.map((r) => r.kind));
}

function toJob(row: CvPosting, kinds: Set<string>): CvJob {
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    company: row.company,
    location: row.location,
    url: row.url,
    postingText: row.postingText,
    langChoice: row.langChoice,
    selection: (row.selection as CvSelection | null) ?? null,
    gaps: row.gaps ?? null,
    letterRequested: row.letterRequested,
    letterText: row.letterText,
    hasCvPdf: kinds.has('cv_pdf'),
    hasLetterPdf: kinds.has('letter_pdf'),
  };
}

async function replaceFiles(postingId: string, kinds: readonly CvFileKind[], files: GeneratedFile[]) {
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx.delete(cvFiles).where(and(eq(cvFiles.postingId, postingId), inArray(cvFiles.kind, [...kinds])));
    if (files.length) {
      await tx.insert(cvFiles).values(
        files.map((f) => ({ id: newId(), postingId, kind: f.kind, fileName: f.fileName, mime: f.mime, bytes: f.bytes })),
      );
    }
  });
}

// ── Banco ───────────────────────────────────────────────────────────────────

export interface BankVersionRow {
  version: number;
  raw: string;
  hash: string;
  source: 'app' | 'pc' | 'import';
  createdAt: Date;
}

export async function getCurrentBankRow(userId: string): Promise<BankVersionRow | null> {
  const [row] = await getDb()
    .select({
      version: cvBankVersions.version,
      raw: cvBankVersions.raw,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
    })
    .from(cvBankVersions)
    .where(eq(cvBankVersions.userId, userId))
    .orderBy(desc(cvBankVersions.version))
    .limit(1);
  return row ?? null;
}

export async function getCurrentBank(userId: string): Promise<{ version: number; bank: CvBank } | null> {
  const [row] = await getDb()
    .select({ version: cvBankVersions.version, content: cvBankVersions.content })
    .from(cvBankVersions)
    .where(eq(cvBankVersions.userId, userId))
    .orderBy(desc(cvBankVersions.version))
    .limit(1);
  if (!row) return null;
  const parsed = validateBank(row.content);
  return parsed.ok ? { version: row.version, bank: parsed.bank } : null;
}

export type SaveBankResult =
  | { status: 'saved'; version: number; hash: string; warnings: BankWarning[] }
  | { status: 'unchanged'; version: number; hash: string; warnings: BankWarning[] }
  | { status: 'conflict'; version: number; hash: string }
  | { status: 'invalid'; errors: string[] };

/**
 * Guarda una versión nueva si `baseVersion` es la actual (0 si aún no hay
 * banco). Un banco igual salvo el formato no crea versión.
 */
export async function saveBank(
  userId: string,
  raw: string,
  baseVersion: number,
  source: 'app' | 'pc' | 'import',
): Promise<SaveBankResult> {
  const parsed = parseBank(raw);
  if (!parsed.ok) return { status: 'invalid', errors: parsed.errors };
  const current = await getCurrentBankRow(userId);
  const currentVersion = current?.version ?? 0;
  if (current && current.hash === parsed.hash) {
    return { status: 'unchanged', version: current.version, hash: current.hash, warnings: parsed.warnings };
  }
  if (baseVersion !== currentVersion) {
    return { status: 'conflict', version: currentVersion, hash: current?.hash ?? '' };
  }
  try {
    await getDb()
      .insert(cvBankVersions)
      .values({
        id: newId(),
        userId,
        version: currentVersion + 1,
        raw,
        content: JSON.parse(raw),
        hash: parsed.hash,
        source,
      });
  } catch (err) {
    // Dos guardados a la vez: el índice único (usuario, versión) frena al segundo.
    const latest = await getCurrentBankRow(userId);
    if (latest && latest.version !== currentVersion) return { status: 'conflict', version: latest.version, hash: latest.hash };
    throw err;
  }
  return { status: 'saved', version: currentVersion + 1, hash: parsed.hash, warnings: parsed.warnings };
}

export async function listBankVersions(userId: string) {
  return getDb()
    .select({
      version: cvBankVersions.version,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
      size: sql<number>`length(${cvBankVersions.raw})`.mapWith(Number),
    })
    .from(cvBankVersions)
    .where(eq(cvBankVersions.userId, userId))
    .orderBy(desc(cvBankVersions.version));
}

export async function getBankVersion(userId: string, version: number): Promise<BankVersionRow | null> {
  const [row] = await getDb()
    .select({
      version: cvBankVersions.version,
      raw: cvBankVersions.raw,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
    })
    .from(cvBankVersions)
    .where(and(eq(cvBankVersions.userId, userId), eq(cvBankVersions.version, version)))
    .limit(1);
  return row ?? null;
}

// ── Ofertas ─────────────────────────────────────────────────────────────────

/** Slug libre para este usuario: el base, o con `-2`, `-3`… */
export async function freeSlug(userId: string, base: string): Promise<string> {
  const rows = await getDb()
    .select({ slug: cvPostings.slug })
    .from(cvPostings)
    .where(and(eq(cvPostings.userId, userId), sql`(${cvPostings.slug} = ${base} OR ${cvPostings.slug} LIKE ${`${base}-%`})`));
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export interface NewPostingInput {
  postingText: string;
  url: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  langChoice: 'auto' | 'en' | 'es';
  letterRequested: boolean;
  source: 'app' | 'bookmarklet';
}

export async function createPosting(userId: string, input: NewPostingInput): Promise<string> {
  const id = newId();
  const now = new Date();
  const slug = await freeSlug(userId, postingSlug(input.company, input.title, now));
  await getDb().insert(cvPostings).values({
    id,
    userId,
    slug,
    kind: 'posting',
    source: input.source,
    title: input.title,
    company: input.company,
    location: input.location,
    url: input.url,
    postingText: input.postingText,
    langChoice: input.langChoice,
    letterRequested: input.letterRequested,
    status: 'queued',
    queuedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function listPostings(userId: string) {
  const db = getDb();
  return db
    .select({
      id: cvPostings.id,
      slug: cvPostings.slug,
      kind: cvPostings.kind,
      source: cvPostings.source,
      title: cvPostings.title,
      company: cvPostings.company,
      lang: cvPostings.lang,
      status: cvPostings.status,
      errorCode: cvPostings.errorCode,
      createdAt: cvPostings.createdAt,
      hasCvPdf: sql<boolean>`exists (select 1 from ${cvFiles} where ${cvFiles.postingId} = ${cvPostings.id} and ${cvFiles.kind} = 'cv_pdf')`,
    })
    .from(cvPostings)
    .where(eq(cvPostings.userId, userId))
    .orderBy(desc(cvPostings.createdAt));
}

export async function getPosting(userId: string, id: string): Promise<CvPosting | null> {
  const [row] = await getDb()
    .select()
    .from(cvPostings)
    .where(and(eq(cvPostings.userId, userId), eq(cvPostings.id, id)))
    .limit(1);
  return row ?? null;
}

export async function listPostingFiles(postingId: string) {
  return getDb()
    .select({
      id: cvFiles.id,
      kind: cvFiles.kind,
      fileName: cvFiles.fileName,
      mime: cvFiles.mime,
      size: sql<number>`length(${cvFiles.bytes})`.mapWith(Number),
      createdAt: cvFiles.createdAt,
    })
    .from(cvFiles)
    .where(eq(cvFiles.postingId, postingId))
    .orderBy(asc(cvFiles.kind), asc(cvFiles.fileName));
}

/** Puesto en la cola (1 = el siguiente), contando el trabajo que esté en marcha. */
export async function queuePosition(posting: Pick<CvPosting, 'status' | 'queuedAt'>): Promise<number | null> {
  if (posting.status !== 'queued') return null;
  const [row] = await getDb()
    .select({
      // En un sql`` crudo postgres-js no serializa un Date: va como texto ISO con cast.
      ahead: sql<number>`count(*) filter (where ${cvPostings.status} = 'queued' and ${cvPostings.queuedAt} < ${posting.queuedAt.toISOString()}::timestamptz)`.mapWith(Number),
      running: sql<number>`count(*) filter (where ${cvPostings.status} in ('selecting', 'rendering'))`.mapWith(Number),
    })
    .from(cvPostings);
  return (row?.ahead ?? 0) + (row?.running ?? 0) + 1;
}

/** Todo lo que enseña el detalle de una oferta (sin los bytes de los ficheros). */
export async function getPostingDetail(userId: string, id: string) {
  const posting = await getPosting(userId, id);
  if (!posting) return null;
  const [files, position, bank] = await Promise.all([
    listPostingFiles(id),
    queuePosition(posting),
    getCurrentBankRow(userId),
  ]);
  return {
    id: posting.id,
    slug: posting.slug,
    kind: posting.kind,
    source: posting.source,
    title: posting.title,
    company: posting.company,
    location: posting.location,
    url: posting.url,
    postingText: posting.postingText,
    langChoice: posting.langChoice,
    lang: posting.lang,
    status: posting.status,
    errorCode: posting.errorCode,
    errorDetail: posting.errorDetail,
    queuePosition: position,
    selection: (posting.selection as CvSelection | null) ?? null,
    headlineBase: posting.headlineBase,
    summaryBase: posting.summaryBase,
    approach: posting.approach,
    gaps: posting.gaps ?? [],
    editorialWarnings: posting.editorialWarnings ?? [],
    letterRequested: posting.letterRequested,
    letterText: posting.letterText,
    bankVersion: posting.bankVersion,
    currentBankVersion: bank?.version ?? null,
    createdAt: posting.createdAt,
    updatedAt: posting.updatedAt,
    files,
  };
}

export type CvPostingDetail = NonNullable<Awaited<ReturnType<typeof getPostingDetail>>>;

export async function updatePostingFields(
  userId: string,
  id: string,
  fields: { title: string | null; company: string | null; location: string | null; url: string | null },
): Promise<boolean> {
  const rows = await getDb()
    .update(cvPostings)
    .set({ ...fields, updatedAt: new Date() })
    .where(and(eq(cvPostings.userId, userId), eq(cvPostings.id, id)))
    .returning({ id: cvPostings.id });
  return rows.length > 0;
}

/** Borra la oferta; sus ficheros se van con ella (ON DELETE CASCADE). */
/**
 * Borra la oferta salvo que se esté generando. La condición va en el propio
 * DELETE para que no gane una carrera contra la cola que la acaba de reclamar.
 */
export async function deletePosting(userId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(cvPostings)
    .where(
      and(
        eq(cvPostings.userId, userId),
        eq(cvPostings.id, id),
        notInArray(cvPostings.status, ['selecting', 'rendering']),
      ),
    )
    .returning({ id: cvPostings.id });
  return rows.length > 0;
}

export async function getFile(userId: string, fileId: string) {
  const [row] = await getDb()
    .select({ fileName: cvFiles.fileName, mime: cvFiles.mime, bytes: cvFiles.bytes })
    .from(cvFiles)
    .innerJoin(cvPostings, eq(cvPostings.id, cvFiles.postingId))
    .where(and(eq(cvFiles.id, fileId), eq(cvPostings.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Vuelve a encolar. `fresh` borra la selección y lo generado para empezar de cero. */
export async function requeuePosting(userId: string, id: string, opts: { fresh?: boolean; letter?: boolean } = {}) {
  const db = getDb();
  const set: Partial<typeof cvPostings.$inferInsert> = {
    status: 'queued',
    errorCode: null,
    errorDetail: null,
    queuedAt: new Date(),
    updatedAt: new Date(),
  };
  if (opts.fresh) {
    Object.assign(set, { selection: null, headlineBase: null, summaryBase: null, approach: null, gaps: null, editorialWarnings: null });
    await db.delete(cvFiles).where(and(eq(cvFiles.postingId, id), inArray(cvFiles.kind, [...GENERATED_CV, ...GENERATED_LETTER])));
  }
  if (opts.letter) {
    Object.assign(set, { letterRequested: true, letterText: null });
    await db.delete(cvFiles).where(and(eq(cvFiles.postingId, id), inArray(cvFiles.kind, [...GENERATED_LETTER])));
  }
  await db.update(cvPostings).set(set).where(and(eq(cvPostings.userId, userId), eq(cvPostings.id, id)));
}

/**
 * Guarda un CV recompilado a mano. Si la oferta había fallado al compilar
 * (p. ej. una traducción que faltaba), con esto queda lista.
 */
export async function saveRenderedCv(id: string, selection: CvSelection, bankVersion: number, files: GeneratedFile[]) {
  await replaceFiles(id, GENERATED_CV, files);
  await getDb()
    .update(cvPostings)
    .set({
      selection,
      lang: selection.lang ?? 'en',
      bankVersion,
      status: 'ready',
      errorCode: null,
      errorDetail: null,
      updatedAt: new Date(),
    })
    .where(eq(cvPostings.id, id));
}

export async function saveRenderedLetter(id: string, text: string, files: GeneratedFile[]) {
  await replaceFiles(id, GENERATED_LETTER, files);
  await getDb()
    .update(cvPostings)
    .set({ letterText: text, letterRequested: true, updatedAt: new Date() })
    .where(eq(cvPostings.id, id));
}

// ── Importación desde el PC ─────────────────────────────────────────────────

export class CvPostingBusy extends Error {
  constructor() {
    super('This posting is being generated right now');
    this.name = 'CvPostingBusy';
  }
}

export interface ImportedPosting {
  kind: 'posting' | 'general';
  title: string | null;
  company: string | null;
  location: string | null;
  url: string | null;
  postingText: string | null;
  selection: CvSelection | null;
  lang: 'en' | 'es' | null;
  letterText: string | null;
  createdAt: Date | null;
  files: { fileName: string; mime: string; bytes: Buffer }[];
}

/**
 * Alta o actualización de una oferta importada, por slug: importar dos veces
 * la misma carpeta deja una sola fila. Sus ficheros originales se guardan como
 * adjuntos y se sustituyen en cada importación.
 */
export async function upsertImportedPosting(userId: string, slug: string, p: ImportedPosting): Promise<{ id: string; created: boolean }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: cvPostings.id, status: cvPostings.status })
      .from(cvPostings)
      .where(and(eq(cvPostings.userId, userId), eq(cvPostings.slug, slug)))
      .limit(1);
    const now = new Date();
    const fields = {
      kind: p.kind,
      title: p.title,
      company: p.company,
      location: p.location,
      url: p.url,
      postingText: p.postingText,
      selection: p.selection,
      lang: p.lang,
      letterRequested: p.letterText !== null,
      letterText: p.letterText,
      updatedAt: now,
    };
    let id: string;
    if (existing) {
      if (existing.status === 'selecting' || existing.status === 'rendering') throw new CvPostingBusy();
      id = existing.id;
      await tx.update(cvPostings).set(fields).where(eq(cvPostings.id, id));
      await tx.delete(cvFiles).where(and(eq(cvFiles.postingId, id), eq(cvFiles.kind, 'attachment')));
    } else {
      id = newId();
      await tx.insert(cvPostings).values({
        id,
        userId,
        slug,
        source: 'import',
        status: 'ready',
        ...fields,
        queuedAt: p.createdAt ?? now,
        createdAt: p.createdAt ?? now,
      });
    }
    if (p.files.length) {
      await tx.insert(cvFiles).values(
        p.files.map((f) => ({ id: newId(), postingId: id, kind: 'attachment' as const, fileName: f.fileName, mime: f.mime, bytes: f.bytes })),
      );
    }
    return { id, created: !existing };
  });
}

// ── Cola ────────────────────────────────────────────────────────────────────

export const cvJobStore: CvJobStore = {
  async claimNext() {
    const [row] = await getDb()
      .update(cvPostings)
      .set({ status: 'selecting', errorCode: null, errorDetail: null, updatedAt: new Date() })
      .where(
        sql`${cvPostings.id} = (
          SELECT ${cvPostings.id} FROM ${cvPostings}
          WHERE ${cvPostings.status} = 'queued'
          ORDER BY ${cvPostings.queuedAt}, ${cvPostings.createdAt}
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )`,
      )
      .returning();
    if (!row) return null;
    return toJob(row, await fileKinds(row.id));
  },

  async setStatus(id, status) {
    await getDb().update(cvPostings).set({ status, updatedAt: new Date() }).where(eq(cvPostings.id, id));
  },

  currentBank: getCurrentBank,

  async saveSelection(id, r) {
    await getDb()
      .update(cvPostings)
      .set({
        selection: r.selection,
        lang: r.lang,
        headlineBase: r.headlineBase,
        summaryBase: r.summaryBase,
        approach: r.approach,
        gaps: r.gaps,
        editorialWarnings: r.editorialWarnings,
        bankVersion: r.bankVersion,
        title: r.title,
        company: r.company,
        location: r.location,
        updatedAt: new Date(),
      })
      .where(eq(cvPostings.id, id));
  },

  async saveCvRender(id, data, files) {
    await replaceFiles(id, GENERATED_CV, files);
    await getDb()
      .update(cvPostings)
      .set({ lang: data.lang, bankVersion: data.bankVersion, updatedAt: new Date() })
      .where(eq(cvPostings.id, id));
  },

  async saveLetter(id, text, files) {
    await replaceFiles(id, GENERATED_LETTER, files);
    await getDb().update(cvPostings).set({ letterText: text, updatedAt: new Date() }).where(eq(cvPostings.id, id));
  },

  async finish(id, outcome: JobOutcome) {
    await getDb()
      .update(cvPostings)
      .set(
        outcome.ok
          ? { status: 'ready', errorCode: null, errorDetail: null, updatedAt: new Date() }
          : { status: 'failed', errorCode: outcome.code, errorDetail: outcome.detail, updatedAt: new Date() },
      )
      .where(eq(cvPostings.id, id));
  },

  async failInterrupted() {
    const rows = await getDb()
      .update(cvPostings)
      .set({
        status: 'failed',
        errorCode: 'interrupted',
        errorDetail: 'The app restarted while this job was running',
        updatedAt: new Date(),
      })
      .where(inArray(cvPostings.status, ['selecting', 'rendering']))
      .returning({ id: cvPostings.id });
    return rows.length;
  },
};
