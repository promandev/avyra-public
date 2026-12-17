/**
 * Secciones del hogar y quién puede abrirlas. Lógica pura: sin base de datos ni
 * Next, para que la compartan servidor, cliente y los tests de `node --test`.
 *
 * El propietario decide, miembro a miembro, qué secciones NO puede abrir cada
 * usuario de solo lectura. Se guarda la lista de bloqueos y no la de permisos:
 * así una sección nueva aparece para todos sin migrar a nadie, como siempre.
 */

import type { HouseholdRole } from '@pradomotica/db';

/** En el orden en que aparecen en el menú. Las claves coinciden con las categorías push. */
export const HOUSEHOLD_SECTIONS = [
  'cameras',
  'lights',
  'heating',
  'ac',
  'vacuum',
  'litter',
  'family',
  'printer',
  'shopping',
] as const;

export type HouseholdSection = (typeof HOUSEHOLD_SECTIONS)[number];

/** Las seis de domótica, que en el menú van dentro del grupo "Domótica". */
export const DOMOTICS_SECTIONS: readonly HouseholdSection[] = [
  'cameras',
  'lights',
  'heating',
  'ac',
  'vacuum',
  'litter',
];

export function isHouseholdSection(value: unknown): value is HouseholdSection {
  return typeof value === 'string' && (HOUSEHOLD_SECTIONS as readonly string[]).includes(value);
}

/**
 * Secciones que puede abrir un miembro. Los bloqueos sólo cuentan para `viewer`:
 * propietarios, admins y el super admin lo ven todo. Las claves desconocidas (una
 * sección que ya no existe) se ignoran, así que retirar una no exige limpiar datos.
 */
export function allowedSections(
  role: HouseholdRole | null,
  denied: readonly string[] | null | undefined,
  isSuperAdmin: boolean,
): HouseholdSection[] {
  if (!role && !isSuperAdmin) return [];
  if (isSuperAdmin || role !== 'viewer') return [...HOUSEHOLD_SECTIONS];
  const blocked = new Set(denied ?? []);
  return HOUSEHOLD_SECTIONS.filter((s) => !blocked.has(s));
}

export function canOpen(
  role: HouseholdRole | null,
  denied: readonly string[] | null | undefined,
  isSuperAdmin: boolean,
  section: HouseholdSection,
): boolean {
  return allowedSections(role, denied, isSuperAdmin).includes(section);
}

/** Por qué no se pudieron guardar las secciones de un viewer (se traduce en la hoja). */
export type ViewerSectionsError = 'notAuthenticated' | 'invalid' | 'forbidden' | 'notViewer';

/**
 * Si un miembro debe recibir un aviso push del hogar de esta categoría. Las
 * categorías coinciden con las claves de sección; un aviso sin categoría (o de
 * una que no es sección) llega a todos, como hasta ahora.
 */
export function receivesHouseholdPush(
  member: { role: HouseholdRole; denied: readonly string[] | null; superAdmin: boolean },
  category: string | undefined,
): boolean {
  if (!category || !isHouseholdSection(category)) return true;
  return canOpen(member.role, member.denied, member.superAdmin, category);
}

/** Lo que se guarda a partir de lo que el propietario deja marcado: el complemento. */
export function deniedFromAllowed(allowed: readonly HouseholdSection[]): HouseholdSection[] {
  const keep = new Set(allowed);
  return HOUSEHOLD_SECTIONS.filter((s) => !keep.has(s));
}
