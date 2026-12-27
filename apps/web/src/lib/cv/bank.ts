/**
 * Banco de experiencia del currículum: forma, validación, hash y la vista que
 * se manda al modelo. Lógica pura (sin BD ni Next) para los tests de `node --test`.
 *
 * El banco es la única fuente de verdad sobre la experiencia real. Aquí solo se
 * comprueba que tiene la forma que espera la plantilla; las claves que no
 * conocemos (`_editorialNotes`, `candidates`, `tags`…) se conservan tal cual.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';

const nonEmpty = z.string().trim().min(1);
const textMap = z.record(z.string(), z.string());

const bulletSchema = z
  .object({
    id: nonEmpty,
    text: nonEmpty,
    text_es: z.string().optional(),
    tags: z.array(z.string()).optional(),
  })
  .passthrough();

const projectSchema = z
  .object({
    id: nonEmpty,
    client: nonEmpty,
    client_es: z.string().optional(),
    role: z.string().optional(),
    role_es: z.string().optional(),
    years: z.string(),
    bullets: z.array(bulletSchema),
    candidates: z.array(z.unknown()).optional(),
  })
  .passthrough();

const noteSchema = z.object({ text: nonEmpty, text_es: z.string().optional() }).passthrough();

const jobSchema = z
  .object({
    id: nonEmpty,
    company: nonEmpty,
    role: nonEmpty,
    role_es: z.string().optional(),
    dates: z.string(),
    location: z.string(),
    location_es: z.string().optional(),
    projects: z.array(projectSchema).min(1),
    crossProjectNote: noteSchema.optional(),
  })
  .passthrough();

export const bankSchema = z
  .object({
    meta: z
      .object({
        name: nonEmpty,
        location: z.string(),
        location_es: z.string().optional(),
        phone: z.string(),
        email: z.string().email(),
        linkedin: z.string().url(),
        github: z.string().url(),
      })
      .passthrough(),
    headlineVariants: textMap.refine((m) => Object.keys(m).length > 0, 'needs at least one variant'),
    headlineVariants_es: textMap.optional(),
    summaryVariants: textMap.refine((m) => Object.keys(m).length > 0, 'needs at least one variant'),
    summaryVariants_es: textMap.optional(),
    experience: z.array(jobSchema).min(1),
    personalProject: z
      .object({
        name: nonEmpty,
        subtitle: z.string(),
        subtitle_es: z.string().optional(),
        dates: z.string(),
        bullets: z.array(bulletSchema),
      })
      .passthrough(),
    skillGroups: z.array(
      z
        .object({
          id: nonEmpty,
          label: nonEmpty,
          label_es: z.string().optional(),
          items: z.array(nonEmpty),
          itemLabels_es: textMap.optional(),
        })
        .passthrough(),
    ),
    education: z.array(
      z
        .object({
          title: nonEmpty,
          title_es: z.string().optional(),
          place: z.string(),
          place_es: z.string().optional(),
          dates: z.string(),
        })
        .passthrough(),
    ),
    languages: z.array(
      z
        .object({
          name: nonEmpty,
          name_es: z.string().optional(),
          level: z.string(),
          level_es: z.string().optional(),
        })
        .passthrough(),
    ),
    previousExperience: noteSchema.optional(),
    _editorialNotes: z.array(z.unknown()).optional(),
  })
  .passthrough();

/** Lo que se lee de `compensation`; el resto (el historial) se ignora a propósito. */
const compensationSchema = z.object({
  moneda: z.string().regex(/^[A-Z]{3}$/).catch('EUR'),
  expectativa: z.object({
    objetivo: z.number().positive().nullish().catch(null),
    minimoParaCambiar: z.number().positive().nullish().catch(null),
  }),
});

export type CvBank = z.infer<typeof bankSchema>;
export type CvJob = CvBank['experience'][number];
export type CvProject = CvJob['projects'][number];
export type CvBullet = CvProject['bullets'][number];
export type CvSkillGroup = CvBank['skillGroups'][number];

export interface BankWarning {
  kind: 'missingEs';
  /** Id del bullet, o `headlineVariants.<id>`, `crossProjectNote.<empresa>`… */
  id: string;
}

export type BankParseResult =
  | { ok: true; bank: CvBank; warnings: BankWarning[]; hash: string }
  | { ok: false; errors: string[] };

/** JSON con las claves ordenadas y sin espacios: dos ficheros iguales salvo el formato dan lo mismo. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function bankHash(content: unknown): string {
  return createHash('sha256').update(canonicalJson(content)).digest('hex');
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) dup.add(v);
    seen.add(v);
  }
  return [...dup];
}

function structuralErrors(bank: CvBank): string[] {
  const errors: string[] = [];
  for (const d of duplicates(bank.experience.map((j) => j.id))) errors.push(`Duplicated company id "${d}"`);
  for (const job of bank.experience) {
    for (const d of duplicates(job.projects.map((p) => p.id))) {
      errors.push(`Duplicated project id "${d}" in company "${job.id}"`);
    }
    if (job.projects.some((p) => p.id === 'includeCrossProjectNote')) {
      errors.push(`Project id "includeCrossProjectNote" is reserved (company "${job.id}")`);
    }
  }
  const bulletIds = [
    ...bank.experience.flatMap((j) => j.projects.flatMap((p) => p.bullets.map((b) => b.id))),
    ...bank.personalProject.bullets.map((b) => b.id),
  ];
  for (const d of duplicates(bulletIds)) errors.push(`Duplicated bullet id "${d}"`);
  for (const d of duplicates(bank.skillGroups.map((g) => g.id))) errors.push(`Duplicated skill group id "${d}"`);
  for (const g of bank.skillGroups) {
    for (const d of duplicates(g.items)) errors.push(`Duplicated skill "${d}" in group "${g.id}"`);
  }
  return errors;
}

function missingSpanish(bank: CvBank): BankWarning[] {
  const warnings: BankWarning[] = [];
  const miss = (id: string) => warnings.push({ kind: 'missingEs', id });
  for (const key of Object.keys(bank.headlineVariants)) {
    if (!bank.headlineVariants_es?.[key]) miss(`headlineVariants.${key}`);
  }
  for (const key of Object.keys(bank.summaryVariants)) {
    if (!bank.summaryVariants_es?.[key]) miss(`summaryVariants.${key}`);
  }
  for (const job of bank.experience) {
    for (const project of job.projects) {
      for (const b of project.bullets) if (!b.text_es) miss(b.id);
    }
    if (job.crossProjectNote && !job.crossProjectNote.text_es) miss(`crossProjectNote.${job.id}`);
  }
  for (const b of bank.personalProject.bullets) if (!b.text_es) miss(b.id);
  if (bank.previousExperience && !bank.previousExperience.text_es) miss('previousExperience');
  return warnings;
}

function zodMessages(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((issue) => {
    const where = issue.path.length ? issue.path.join('.') : '(root)';
    return `${where}: ${issue.message}`;
  });
}

/** Valida un banco ya parseado. */
export function validateBank(value: unknown): BankParseResult {
  const parsed = bankSchema.safeParse(value);
  if (!parsed.success) return { ok: false, errors: zodMessages(parsed.error) };
  const errors = structuralErrors(parsed.data);
  if (errors.length) return { ok: false, errors };
  return { ok: true, bank: parsed.data, warnings: missingSpanish(parsed.data), hash: bankHash(value) };
}

/** Valida el texto de un `content-bank.json`. */
export function parseBank(raw: string): BankParseResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  return validateBank(value);
}

/**
 * Lo que ve el modelo: sin candidatos (autoría sin confirmar, nunca van al CV),
 * sin datos de contacto (no hacen falta para elegir y no salen de la Pi) y sin
 * datos salariales (la expectativa va aparte: `salaryExpectation`).
 */
export function modelView(bank: CvBank): Record<string, unknown> {
  const copy = structuredClone(bank) as Record<string, unknown> & CvBank;
  delete (copy as Record<string, unknown>)._readme;
  delete (copy as Record<string, unknown>).compensation;
  (copy as Record<string, unknown>).meta = { name: bank.meta.name };
  for (const job of copy.experience) {
    for (const project of job.projects) delete (project as Record<string, unknown>).candidates;
  }
  return copy;
}

/**
 * La única cifra salarial que puede salir hacia el modelo, y solo en las
 * respuestas: el objetivo o, si no hay, el mínimo. Ni el historial ni las notas
 * libres (que podrían citarlo) se leen aquí. `null` si el banco no trae cifra.
 */
export function salaryExpectation(bank: CvBank): string | null {
  const parsed = compensationSchema.safeParse((bank as Record<string, unknown>).compensation);
  if (!parsed.success) return null;
  const { moneda, expectativa } = parsed.data;
  const amount = expectativa.objetivo ?? expectativa.minimoParaCambiar;
  return amount ? `${amount} ${moneda} gross per year` : null;
}

export function editorialNotes(bank: CvBank): string[] {
  return (bank._editorialNotes ?? []).filter((n): n is string => typeof n === 'string');
}
