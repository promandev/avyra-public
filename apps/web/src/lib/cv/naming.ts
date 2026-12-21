/**
 * Nombres de los ficheros que se generan, con la regla del kit local:
 * `<Nombre>_<PrimerApellido>_CV_<año>_<IDIOMA>.pdf`. Lógica pura.
 */

import type { CvLang } from './selection';

function nameParts(fullName: string): [string, string] {
  const [first = 'CV', surname = ''] = fullName.trim().split(/\s+/);
  return [first, surname];
}

function join(parts: string[]): string {
  return parts.filter(Boolean).join('_');
}

export function cvFileName(fullName: string, lang: CvLang, year: number, ext: 'pdf' | 'tex' = 'pdf'): string {
  const [first, surname] = nameParts(fullName);
  return `${join([first, surname, 'CV', String(year), lang.toUpperCase()])}.${ext}`;
}

export function letterFileName(fullName: string, lang: CvLang, year: number, ext: 'pdf' | 'tex' = 'pdf'): string {
  const [first, surname] = nameParts(fullName);
  return `${join([first, surname, 'Cover_Letter', String(year), lang.toUpperCase()])}.${ext}`;
}

/** Cabecera de descarga con el nombre en UTF-8 (RFC 5987) y una versión ASCII de reserva. */
export function contentDisposition(fileName: string, inline = false): string {
  const ascii = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Slug de una oferta: `<empresa>-<puesto>-<fecha>`, como en el kit local. */
export function postingSlug(company: string | null | undefined, title: string | null | undefined, date: Date): string {
  const base = `${company || 'company'}-${title || 'position'}-${date.toISOString().slice(0, 10)}`;
  return base
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}
