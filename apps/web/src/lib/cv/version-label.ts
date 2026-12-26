/**
 * Etiqueta `major.minor.patch` de cada versión del banco. Es solo para leer:
 * los conflictos y las referencias usan el número entero de la versión.
 * Lógica pura (sin BD ni Next) para los tests de `node --test`.
 *
 * - patch: cambian textos, traducciones, etiquetas, fechas, notas o candidatos.
 * - minor: se añade o se quita algo que se puede elegir para un CV.
 * - major: solo si lo pide el dueño.
 */

import type { CvBank } from './bank';

export type BankBump = 'major' | 'minor' | 'patch';

export const FIRST_LABEL = '1.0.0';

/** Lo que se puede elegir para un CV, identificado por su id o su nombre. */
function selectable(bank: CvBank): Set<string> {
  const keys = new Set<string>();
  const add = (...parts: string[]) => keys.add(JSON.stringify(parts));
  for (const job of bank.experience) {
    add('company', job.id);
    for (const project of job.projects) {
      add('project', job.id, project.id);
      for (const bullet of project.bullets) add('bullet', bullet.id);
    }
  }
  for (const bullet of bank.personalProject.bullets) add('bullet', bullet.id);
  for (const group of bank.skillGroups) {
    add('skillGroup', group.id);
    for (const item of group.items) add('skill', group.id, item);
  }
  for (const key of Object.keys(bank.headlineVariants)) add('headline', key);
  for (const key of Object.keys(bank.summaryVariants)) add('summary', key);
  for (const e of bank.education) add('education', e.title, e.place);
  for (const l of bank.languages) add('language', l.name);
  return keys;
}

/** `minor` si se ha añadido o quitado algo elegible; si no, `patch`. */
export function classifyChange(previous: CvBank, next: CvBank): 'minor' | 'patch' {
  const before = selectable(previous);
  const after = selectable(next);
  return before.size === after.size && [...before].every((k) => after.has(k)) ? 'patch' : 'minor';
}

/** Etiqueta guardada, o la que le toca a una versión anterior a las etiquetas (v1 → 1.0.0). */
export function labelOf(row: { version: number; label: string | null }): string {
  return row.label ?? `1.${row.version - 1}.0`;
}

export function nextLabel(current: string, bump: BankBump): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!match) throw new Error(`Invalid bank label "${current}"`);
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number];
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}
