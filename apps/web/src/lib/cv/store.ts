import 'server-only';
import { and, asc, desc, eq, inArray, isNull, lt, ne, notInArray, sql } from 'drizzle-orm';

import { cvApplicationEvents, cvBankVersions, cvFiles, cvPostings, cvQuestions, getDb, type CvFileKind, type CvPosting } from '@pradomotica/db';
import { newId } from '../id';
import { newestFirst, type ApplicationEntry, type ApplicationMark, type NewApplicationEntry } from './application';
import { parseBank, validateBank, type BankWarning, type CvBank } from './bank';
import { GENERIC_SLUGS, type StoredGeneric } from './generic';
import type { CvJob, CvJobStore, GeneratedFile, JobOutcome } from './jobs';
import { postingSlug } from './naming';
import { MAX_QUESTION_HISTORY } from './prompt';
import type { CvLang, CvSelection } from './selection';
import { classifyChange, FIRST_LABEL, labelOf, nextLabel } from './version-label';

/**
 * Acceso a la BD de la sección Currículum: la cola (implementa `CvJobStore`),
 * el banco versionado y las ofertas con sus ficheros. Todo filtra por usuario.
 */

const GENERATED_CV = ['cv_pdf', 'cv_tex'] as const;
const GENERATED_LETTER = ['letter_pdf', 'letter_tex'] as const;
/** Ofertas de verdad con texto: las únicas de las que se sacan datos clave. */
const hasText = sql`${cvPostings.kind} = 'posting' and btrim(coalesce(${cvPostings.postingText}, '')) <> ''`;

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
  /** `major.minor.patch`: solo para enseñarla. */
  label: string;
  raw: string;
  hash: string;
  source: 'app' | 'pc' | 'import';
  createdAt: Date;
}

export async function getCurrentBankRow(userId: string): Promise<BankVersionRow | null> {
  const [row] = await getDb()
    .select({
      version: cvBankVersions.version,
      label: cvBankVersions.label,
      raw: cvBankVersions.raw,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
    })
    .from(cvBankVersions)
    .where(eq(cvBankVersions.userId, userId))
    .orderBy(desc(cvBankVersions.version))
    .limit(1);
  return row ? { ...row, label: labelOf(row) } : null;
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
  | { status: 'saved'; version: number; label: string; hash: string; warnings: BankWarning[] }
  | { status: 'unchanged'; version: number; label: string; hash: string; warnings: BankWarning[] }
  | { status: 'conflict'; version: number; label: string | null; hash: string }
  | { status: 'invalid'; errors: string[] };

/**
 * Guarda una versión nueva si `baseVersion` es la actual (0 si aún no hay
 * banco). Un banco igual salvo el formato no crea versión. La etiqueta sale de
 * comparar con la actual; `major` la sube a la siguiente versión mayor.
 */
export async function saveBank(
  userId: string,
  raw: string,
  baseVersion: number,
  source: 'app' | 'pc' | 'import',
  { major = false }: { major?: boolean } = {},
): Promise<SaveBankResult> {
  const parsed = parseBank(raw);
  if (!parsed.ok) return { status: 'invalid', errors: parsed.errors };
  const current = await getCurrentBankRow(userId);
  const currentVersion = current?.version ?? 0;
  if (current && current.hash === parsed.hash) {
    return { status: 'unchanged', version: current.version, label: current.label, hash: current.hash, warnings: parsed.warnings };
  }
  if (baseVersion !== currentVersion) {
    return { status: 'conflict', version: currentVersion, label: current?.label ?? null, hash: current?.hash ?? '' };
  }
  let label = FIRST_LABEL;
  if (current) {
    const previous = parseBank(current.raw);
    // Si el banco anterior ya no pasa la validación no se puede comparar: minor.
    const bump = major ? 'major' : previous.ok ? classifyChange(previous.bank, parsed.bank) : 'minor';
    label = nextLabel(current.label, bump);
  }
  try {
    await getDb()
      .insert(cvBankVersions)
      .values({
        id: newId(),
        userId,
        version: currentVersion + 1,
        label,
        raw,
        content: JSON.parse(raw),
        hash: parsed.hash,
        source,
      });
  } catch (err) {
    // Dos guardados a la vez: el índice único (usuario, versión) frena al segundo.
    const latest = await getCurrentBankRow(userId);
    if (latest && latest.version !== currentVersion) return { status: 'conflict', version: latest.version, label: latest.label, hash: latest.hash };
    throw err;
  }
  return { status: 'saved', version: currentVersion + 1, label, hash: parsed.hash, warnings: parsed.warnings };
}

export async function listBankVersions(userId: string) {
  const rows = await getDb()
    .select({
      version: cvBankVersions.version,
      label: cvBankVersions.label,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
      size: sql<number>`length(${cvBankVersions.raw})`.mapWith(Number),
    })
    .from(cvBankVersions)
    .where(eq(cvBankVersions.userId, userId))
    .orderBy(desc(cvBankVersions.version));
  return rows.map((row) => ({ ...row, label: labelOf(row) }));
}

export async function getBankVersion(userId: string, version: number): Promise<BankVersionRow | null> {
  const [row] = await getDb()
    .select({
      version: cvBankVersions.version,
      label: cvBankVersions.label,
      raw: cvBankVersions.raw,
      hash: cvBankVersions.hash,
      source: cvBankVersions.source,
      createdAt: cvBankVersions.createdAt,
    })
    .from(cvBankVersions)
    .where(and(eq(cvBankVersions.userId, userId), eq(cvBankVersions.version, version)))
    .limit(1);
  return row ? { ...row, label: labelOf(row) } : null;
}

/** Etiqueta de una versión del banco, sin traerse su contenido. */
async function getBankLabel(userId: string, version: number | null): Promise<string | null> {
  if (version === null) return null;
  const [row] = await getDb()
    .select({ version: cvBankVersions.version, label: cvBankVersions.label })
    .from(cvBankVersions)
    .where(and(eq(cvBankVersions.userId, userId), eq(cvBankVersions.version, version)))
    .limit(1);
  return row ? labelOf(row) : null;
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

/** Sólo ofertas: los CV generales no son de ninguna y se ofrecen aparte. */
export async function listPostings(userId: string) {
  const db = getDb();
  const marks = await listApplicationMarks(userId);
  const rows = await db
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
    .where(and(eq(cvPostings.userId, userId), eq(cvPostings.kind, 'posting')))
    .orderBy(desc(cvPostings.createdAt));
  return rows.map((row) => ({ ...row, application: marks.get(row.id) ?? [] }));
}

const isGeneric = (userId: string) =>
  and(
    eq(cvPostings.userId, userId),
    eq(cvPostings.kind, 'general'),
    sql`jsonb_typeof(${cvPostings.selection}) = 'object'`,
  );

/** Idiomas con CV genérico y la oferta-soporte donde se edita cada uno. */
export async function listGenericCvs(userId: string): Promise<{ lang: CvLang; id: string }[]> {
  const rows = await getDb()
    .select({ id: cvPostings.id, slug: cvPostings.slug })
    .from(cvPostings)
    .where(and(isGeneric(userId), inArray(cvPostings.slug, Object.values(GENERIC_SLUGS))));
  return (['es', 'en'] as const).flatMap((lang) => {
    const row = rows.find((r) => r.slug === GENERIC_SLUGS[lang]);
    return row ? [{ lang, id: row.id }] : [];
  });
}

export async function getGenericCv(userId: string, lang: CvLang): Promise<StoredGeneric | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: cvPostings.id, status: cvPostings.status, selection: cvPostings.selection, bankVersion: cvPostings.bankVersion })
    .from(cvPostings)
    .where(and(isGeneric(userId), eq(cvPostings.slug, GENERIC_SLUGS[lang])))
    .limit(1);
  if (!row) return null;
  const [pdf] = await db
    .select({ id: cvFiles.id, fileName: cvFiles.fileName })
    .from(cvFiles)
    .where(and(eq(cvFiles.postingId, row.id), eq(cvFiles.kind, 'cv_pdf')))
    .limit(1);
  return { ...row, selection: row.selection as CvSelection, pdf: pdf ?? null };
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
  const [files, position, bank, bankLabel] = await Promise.all([
    listPostingFiles(id),
    queuePosition(posting),
    getCurrentBankRow(userId),
    getBankLabel(userId, posting.bankVersion),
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
    facts: posting.facts ?? null,
    factsError: posting.factsError,
    letterRequested: posting.letterRequested,
    letterText: posting.letterText,
    bankVersion: posting.bankVersion,
    bankLabel,
    currentBankVersion: bank?.version ?? null,
    currentBankLabel: bank?.label ?? null,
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

/** Olvida los datos clave (o el error) para que la cola los vuelva a sacar; false si no hay oferta con texto. */
export async function requeueFacts(userId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .update(cvPostings)
    .set({ facts: null, factsError: null })
    .where(and(eq(cvPostings.userId, userId), eq(cvPostings.id, id), hasText))
    .returning({ id: cvPostings.id });
  return rows.length > 0;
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

// ── Preguntas ───────────────────────────────────────────────────────────────
// La oferta ya viene comprobada como del usuario en las rutas; aun así, borrar
// y reintentar exigen que la pregunta sea de esa oferta.

export async function listQuestions(postingId: string) {
  const rows = await getDb()
    .select()
    .from(cvQuestions)
    .where(eq(cvQuestions.postingId, postingId))
    .orderBy(asc(cvQuestions.createdAt));
  return rows.map((q) => ({
    id: q.id,
    question: q.question,
    status: q.status,
    answer: q.answer,
    notes: q.notes ?? [],
    errorCode: q.errorCode,
    createdAt: q.createdAt,
  }));
}

export async function createQuestion(postingId: string, question: string): Promise<string> {
  const id = newId();
  const now = new Date();
  await getDb().insert(cvQuestions).values({ id, postingId, question, queuedAt: now, createdAt: now, updatedAt: now });
  return id;
}

/** `busy` si se está contestando: la condición va en el DELETE para no competir con la cola. */
export async function deleteQuestion(postingId: string, id: string): Promise<'ok' | 'busy' | 'not_found'> {
  const own = and(eq(cvQuestions.id, id), eq(cvQuestions.postingId, postingId));
  const rows = await getDb()
    .delete(cvQuestions)
    .where(and(own, ne(cvQuestions.status, 'answering')))
    .returning({ id: cvQuestions.id });
  if (rows.length) return 'ok';
  const [left] = await getDb().select({ id: cvQuestions.id }).from(cvQuestions).where(own).limit(1);
  return left ? 'busy' : 'not_found';
}

/** Vuelve a encolar una pregunta fallida; false si no existe o no había fallado. */
export async function retryQuestion(postingId: string, id: string): Promise<boolean> {
  const now = new Date();
  const rows = await getDb()
    .update(cvQuestions)
    .set({ status: 'queued', errorCode: null, errorDetail: null, queuedAt: now, updatedAt: now })
    .where(and(eq(cvQuestions.id, id), eq(cvQuestions.postingId, postingId), eq(cvQuestions.status, 'failed')))
    .returning({ id: cvQuestions.id });
  return rows.length > 0;
}

// ── Seguimiento de la candidatura ───────────────────────────────────────────
// Nunca escribe en cv_postings: ni la cola ni la importación se enteran, y la
// página no pierde los retoques a medias (dependen de su updated_at).

/** Entradas de todas las ofertas del usuario, sin las notas: es lo que pinta la lista. */
export async function listApplicationMarks(userId: string): Promise<Map<string, ApplicationMark[]>> {
  const rows = await getDb()
    .select({
      id: cvApplicationEvents.id,
      postingId: cvApplicationEvents.postingId,
      status: cvApplicationEvents.status,
      happenedOn: cvApplicationEvents.happenedOn,
      createdAt: cvApplicationEvents.createdAt,
    })
    .from(cvApplicationEvents)
    .innerJoin(cvPostings, eq(cvPostings.id, cvApplicationEvents.postingId))
    .where(eq(cvPostings.userId, userId));
  const byPosting = new Map<string, ApplicationMark[]>();
  for (const { postingId, createdAt, ...mark } of rows) {
    const list = byPosting.get(postingId) ?? [];
    list.push({ ...mark, createdAt: createdAt.toISOString() });
    byPosting.set(postingId, list);
  }
  return byPosting;
}

export async function listApplicationEntries(postingId: string): Promise<ApplicationEntry[]> {
  const rows = await getDb().select().from(cvApplicationEvents).where(eq(cvApplicationEvents.postingId, postingId));
  return newestFirst(
    rows.map((e) => ({
      id: e.id,
      status: e.status,
      happenedOn: e.happenedOn,
      note: e.note,
      source: e.source,
      createdAt: e.createdAt.toISOString(),
    })),
  );
}

export async function addApplicationEntry(postingId: string, entry: NewApplicationEntry): Promise<string> {
  const id = newId();
  await getDb().insert(cvApplicationEvents).values({ id, postingId, ...entry, createdAt: new Date() });
  return id;
}

/** false si la entrada no existe o es de otra oferta. */
export async function deleteApplicationEntry(postingId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(cvApplicationEvents)
    .where(and(eq(cvApplicationEvents.id, id), eq(cvApplicationEvents.postingId, postingId)))
    .returning({ id: cvApplicationEvents.id });
  return rows.length > 0;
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
      .select({ id: cvPostings.id, status: cvPostings.status, postingText: cvPostings.postingText })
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
      // Con otra selección, el PDF genérico guardado ya no vale: se rehace al descargarlo.
      ...(p.kind === 'general' ? { bankVersion: null } : {}),
      updatedAt: now,
    };
    let id: string;
    if (existing) {
      if (existing.status === 'selecting' || existing.status === 'rendering') throw new CvPostingBusy();
      id = existing.id;
      // Con otro texto, los datos clave guardados ya no valen.
      const facts = existing.postingText === p.postingText ? {} : { facts: null, factsError: null };
      await tx.update(cvPostings).set({ ...fields, ...facts }).where(eq(cvPostings.id, id));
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
  async claimNextQuestion() {
    const db = getDb();
    const [row] = await db
      .update(cvQuestions)
      .set({ status: 'answering', errorCode: null, errorDetail: null, updatedAt: new Date() })
      .where(
        sql`${cvQuestions.id} = (
          SELECT ${cvQuestions.id} FROM ${cvQuestions}
          WHERE ${cvQuestions.status} = 'queued'
          ORDER BY ${cvQuestions.queuedAt}, ${cvQuestions.createdAt}
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )`,
      )
      .returning();
    if (!row) return null;
    const [posting] = await db.select().from(cvPostings).where(eq(cvPostings.id, row.postingId)).limit(1);
    // La oferta se borró entre medias y la pregunta se fue con ella.
    if (!posting) return null;
    const earlier = await db
      .select({ question: cvQuestions.question, answer: cvQuestions.answer })
      .from(cvQuestions)
      .where(and(eq(cvQuestions.postingId, row.postingId), eq(cvQuestions.status, 'ready'), lt(cvQuestions.createdAt, row.createdAt)))
      .orderBy(desc(cvQuestions.createdAt))
      .limit(MAX_QUESTION_HISTORY);
    return {
      id: row.id,
      postingId: posting.id,
      userId: posting.userId,
      question: row.question,
      posting: {
        title: posting.title,
        company: posting.company,
        location: posting.location,
        url: posting.url,
        postingText: posting.postingText,
        selection: (posting.selection as CvSelection | null) ?? null,
        approach: posting.approach,
        gaps: posting.gaps ?? [],
        editorialWarnings: posting.editorialWarnings ?? [],
        letterText: posting.letterText,
      },
      history: earlier.reverse().map((q) => ({ question: q.question, answer: q.answer ?? '' })),
    };
  },

  async finishQuestion(id, outcome) {
    await getDb()
      .update(cvQuestions)
      .set(
        outcome.ok
          ? { status: 'ready', answer: outcome.answer, notes: outcome.notes, bankVersion: outcome.bankVersion, errorCode: null, errorDetail: null, updatedAt: new Date() }
          : { status: 'failed', errorCode: outcome.code, errorDetail: outcome.detail, updatedAt: new Date() },
      )
      .where(eq(cvQuestions.id, id));
  },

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

  async nextWithoutFacts() {
    const [row] = await getDb()
      .select({ id: cvPostings.id, postingText: cvPostings.postingText, url: cvPostings.url })
      .from(cvPostings)
      .where(and(hasText, isNull(cvPostings.facts), isNull(cvPostings.factsError)))
      .orderBy(desc(cvPostings.createdAt))
      .limit(1);
    return row ? { ...row, postingText: row.postingText ?? '' } : null;
  },

  // Sin tocar updated_at: la página perdería los retoques a medias de la selección.
  async saveFacts(job, outcome) {
    await getDb()
      .update(cvPostings)
      .set(outcome.ok ? { facts: outcome.facts, factsError: null } : { factsError: outcome.code })
      .where(and(eq(cvPostings.id, job.id), eq(cvPostings.postingText, job.postingText)));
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
    const questions = await getDb()
      .update(cvQuestions)
      .set({
        status: 'failed',
        errorCode: 'interrupted',
        errorDetail: 'The app restarted while this question was being answered',
        updatedAt: new Date(),
      })
      .where(eq(cvQuestions.status, 'answering'))
      .returning({ id: cvQuestions.id });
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
    return rows.length + questions.length;
  },
};
