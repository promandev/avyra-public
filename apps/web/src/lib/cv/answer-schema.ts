/**
 * Esquema JSON de la respuesta del modelo, construido en cada ejecución a partir
 * del banco: empresas y proyectos como propiedades fijas y cada id como `enum`,
 * de modo que el modelo no puede nombrar nada que no exista. La app vuelve a
 * validar después (ver `selection.ts`), haga lo que haga el CLI con el esquema.
 */

import type { CvBank } from './bank';
import { CROSS_NOTE_KEY, type CvLang, type CvSelection } from './selection.ts';

/** El esquema va como argumento del CLI: muy por debajo del límite de 128 KB de Linux. */
export const MAX_SCHEMA_BYTES = 100_000;

type JsonSchema = Record<string, unknown>;

function idList(ids: string[]): JsonSchema {
  // `enum` no admite listas vacías: un proyecto sin bullets solo acepta [].
  if (ids.length === 0) return { type: 'array', items: { type: 'string' }, maxItems: 0 };
  return { type: 'array', items: { type: 'string', enum: ids }, uniqueItems: true };
}

function strictObject(properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchema {
  return { type: 'object', additionalProperties: false, required, properties };
}

export function buildSelectionSchema(bank: CvBank, langChoice: 'auto' | CvLang): JsonSchema {
  const experience: Record<string, JsonSchema> = {};
  for (const job of bank.experience) {
    const projects: Record<string, JsonSchema> = {};
    for (const project of job.projects) projects[project.id] = idList(project.bullets.map((b) => b.id));
    if (job.crossProjectNote) projects[CROSS_NOTE_KEY] = { type: 'boolean' };
    experience[job.id] = { anyOf: [{ type: 'null' }, strictObject(projects)] };
  }

  const skillItem = {
    anyOf: bank.skillGroups.map((g) =>
      strictObject(
        {
          id: { type: 'string', const: g.id },
          items: { type: 'array', items: { type: 'string', enum: g.items }, uniqueItems: true },
        },
        ['id'],
      ),
    ),
  };

  const text = { type: 'string', minLength: 1 };
  const selection = strictObject({
    lang: langChoice === 'auto' ? { type: 'string', enum: ['en', 'es'] } : { type: 'string', const: langChoice },
    headline: text,
    summary: text,
    experience: strictObject(experience),
    personalProject: idList(bank.personalProject.bullets.map((b) => b.id)),
    skills: { type: 'array', items: skillItem },
    includePreviousExperience: { type: 'boolean' },
  });

  return strictObject({
    posting: strictObject({
      title: { type: 'string' },
      company: { type: 'string' },
      location: { type: 'string' },
    }),
    selection,
    headlineBase: { type: 'string', enum: Object.keys(bank.headlineVariants) },
    summaryBase: { type: 'string', enum: Object.keys(bank.summaryVariants) },
    approach: text,
    gaps: { type: 'array', items: { type: 'string' } },
    editorialWarnings: { type: 'array', items: { type: 'string' } },
  });
}

export const LETTER_SCHEMA: JsonSchema = strictObject({ letter: { type: 'string', minLength: 1 } });

export const QUESTION_SCHEMA: JsonSchema = strictObject({
  answer: { type: 'string', minLength: 1 },
  notes: { type: 'array', items: { type: 'string' } },
});

/** Respuesta a una pregunta y avisos para el dueño, o null si no tiene la forma pedida. */
export function parseQuestionAnswer(value: unknown): { answer: string; notes: string[] } | null {
  if (!value || typeof value !== 'object') return null;
  const { answer, notes } = value as Record<string, unknown>;
  const list = strings(notes);
  if (typeof answer !== 'string' || !answer.trim() || !list) return null;
  return { answer: answer.trim(), notes: list.map((n) => n.trim()).filter(Boolean) };
}

export interface SelectionAnswer {
  posting: { title: string; company: string; location: string };
  selection: CvSelection;
  headlineBase: string;
  summaryBase: string;
  approach: string;
  gaps: string[];
  editorialWarnings: string[];
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
}

/**
 * Comprueba la forma de la respuesta (no los ids: eso es `validateSelection`).
 * Devuelve la respuesta tipada o la lista de errores para el reintento.
 */
export function parseSelectionAnswer(bank: CvBank, value: unknown): { answer: SelectionAnswer } | { errors: string[] } {
  const errors: string[] = [];
  if (!value || typeof value !== 'object') return { errors: ['The answer must be a JSON object'] };
  const v = value as Record<string, unknown>;
  const posting = v.posting as Record<string, unknown> | undefined;
  if (!posting || typeof posting !== 'object') errors.push('posting is missing');
  if (!v.selection || typeof v.selection !== 'object') errors.push('selection is missing');
  if (typeof v.headlineBase !== 'string' || !(v.headlineBase in bank.headlineVariants)) {
    errors.push(`headlineBase must be one of: ${Object.keys(bank.headlineVariants).join(', ')}`);
  }
  if (typeof v.summaryBase !== 'string' || !(v.summaryBase in bank.summaryVariants)) {
    errors.push(`summaryBase must be one of: ${Object.keys(bank.summaryVariants).join(', ')}`);
  }
  if (typeof v.approach !== 'string' || !v.approach.trim()) errors.push('approach is missing');
  const gaps = strings(v.gaps);
  const warnings = strings(v.editorialWarnings);
  if (!gaps) errors.push('gaps must be a list of strings');
  if (!warnings) errors.push('editorialWarnings must be a list of strings');
  if (errors.length) return { errors };
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  return {
    answer: {
      posting: { title: str(posting!.title), company: str(posting!.company), location: str(posting!.location) },
      selection: v.selection as CvSelection,
      headlineBase: v.headlineBase as string,
      summaryBase: v.summaryBase as string,
      approach: (v.approach as string).trim(),
      gaps: gaps!,
      editorialWarnings: warnings!,
    },
  };
}
