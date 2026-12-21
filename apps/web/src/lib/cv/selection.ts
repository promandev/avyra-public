/**
 * Selección de un CV: qué bullets, en qué orden, qué grupos de skills. Mismo
 * formato que `selection.json` del kit local, para que las ofertas importadas y
 * las nuevas sean intercambiables.
 *
 * La misma validación sirve para la respuesta del modelo, para lo que el dueño
 * edita en el móvil y para las importaciones: ningún id que no exista en el
 * banco llega a la plantilla.
 */

import type { CvBank } from './bank';

export type CvLang = 'en' | 'es';

/** Bullets por proyecto, más la nota común de la empresa. */
export type CompanySelection = { [projectId: string]: string[] | boolean | undefined } & {
  includeCrossProjectNote?: boolean;
};

export interface CvSelection {
  _comment?: string;
  lang?: CvLang;
  /** Id de una variante de `headlineVariants` o texto adaptado. */
  headline?: string;
  /** Id de una variante de `summaryVariants` o texto adaptado. */
  summary?: string;
  /** `null` omite la empresa entera. */
  experience?: Record<string, CompanySelection | null>;
  personalProject?: string[];
  skills?: { id: string; items?: string[] }[];
  includePreviousExperience?: boolean;
}

export const CROSS_NOTE_KEY = 'includeCrossProjectNote';

export function isVariant(
  bank: CvBank,
  base: 'headlineVariants' | 'summaryVariants',
  choice: string | undefined,
): boolean {
  return Object.prototype.hasOwnProperty.call(bank[base], choice ?? 'default');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function checkIds(
  errors: string[],
  ids: unknown,
  valid: Set<string>,
  where: string,
): void {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    errors.push(`${where} must be a list of ids`);
    return;
  }
  const seen = new Set<string>();
  for (const id of ids as string[]) {
    if (!valid.has(id)) errors.push(`Unknown bullet id "${id}" in ${where}`);
    if (seen.has(id)) errors.push(`Bullet id "${id}" repeated in ${where}`);
    seen.add(id);
  }
}

/** Errores en inglés y concretos: se le devuelven tal cual al modelo para que corrija. */
export function validateSelection(bank: CvBank, value: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(value)) return ['The selection must be an object'];
  const sel = value as Record<string, unknown>;

  if (sel.lang !== undefined && sel.lang !== 'en' && sel.lang !== 'es') {
    errors.push(`Unsupported lang "${String(sel.lang)}" (use "en" or "es")`);
  }
  for (const key of ['headline', 'summary'] as const) {
    const v = sel[key];
    if (v !== undefined && (typeof v !== 'string' || !v.trim())) errors.push(`${key} must be a non-empty string`);
  }

  if (sel.experience !== undefined) {
    if (!isObject(sel.experience)) {
      errors.push('experience must be an object keyed by company id');
    } else {
      for (const [companyId, companySel] of Object.entries(sel.experience)) {
        const job = bank.experience.find((j) => j.id === companyId);
        if (!job) {
          errors.push(`Unknown company id "${companyId}"`);
          continue;
        }
        if (companySel === null) continue;
        if (!isObject(companySel)) {
          errors.push(`experience.${companyId} must be an object or null`);
          continue;
        }
        for (const [projectId, ids] of Object.entries(companySel)) {
          if (projectId === CROSS_NOTE_KEY) {
            if (typeof ids !== 'boolean') errors.push(`experience.${companyId}.${CROSS_NOTE_KEY} must be true or false`);
            continue;
          }
          const project = job.projects.find((p) => p.id === projectId);
          if (!project) {
            errors.push(`Unknown project id "${projectId}" in company "${companyId}"`);
            continue;
          }
          checkIds(errors, ids, new Set(project.bullets.map((b) => b.id)), `project "${projectId}"`);
        }
      }
    }
  }

  if (sel.personalProject !== undefined) {
    checkIds(
      errors,
      sel.personalProject,
      new Set(bank.personalProject.bullets.map((b) => b.id)),
      'personalProject',
    );
  }

  if (sel.skills !== undefined) {
    if (!Array.isArray(sel.skills)) {
      errors.push('skills must be a list of groups');
    } else {
      const seen = new Set<string>();
      for (const entry of sel.skills) {
        if (!isObject(entry) || typeof entry.id !== 'string') {
          errors.push('Each skills entry needs an id');
          continue;
        }
        const group = bank.skillGroups.find((g) => g.id === entry.id);
        if (!group) {
          errors.push(`Unknown skill group "${entry.id}"`);
          continue;
        }
        if (seen.has(entry.id)) errors.push(`Skill group "${entry.id}" repeated`);
        seen.add(entry.id);
        if (entry.items !== undefined) {
          if (!Array.isArray(entry.items) || entry.items.some((i) => typeof i !== 'string')) {
            errors.push(`skills.${entry.id}.items must be a list of skills`);
          } else {
            for (const item of entry.items as string[]) {
              if (!group.items.includes(item)) errors.push(`Unknown skill "${item}" in group "${entry.id}"`);
            }
          }
        }
      }
    }
  }

  if (sel.includePreviousExperience !== undefined && typeof sel.includePreviousExperience !== 'boolean') {
    errors.push('includePreviousExperience must be true or false');
  }
  return errors;
}

/** Cuántos bullets lleva la selección (para la lista de ofertas y los tests). */
export function selectedBulletCount(sel: CvSelection): number {
  let n = sel.personalProject?.length ?? 0;
  for (const company of Object.values(sel.experience ?? {})) {
    if (!company) continue;
    for (const [key, ids] of Object.entries(company)) {
      if (key !== CROSS_NOTE_KEY && Array.isArray(ids)) n += ids.length;
    }
  }
  return n;
}
