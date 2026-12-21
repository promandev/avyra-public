/**
 * Cuerpo LaTeX del CV y de la carta, a partir del banco y de la selección.
 * Port de `scripts/render-cv.mjs` del kit local: misma salida, salvo dos cosas
 * hechas a propósito: el texto de los enlaces de LinkedIn y GitHub sale de sus
 * URLs (el original lo llevaba escrito a mano) y la barra invertida se escapa
 * bien (el original la rompía al escapar después las llaves).
 *
 * Solo genera el cuerpo (desde `\hypersetup` hasta `\end{document}`): el
 * preámbulo vive con el compilador, en el cv-worker, que devuelve el `.tex`
 * completo. No inventa contenido: solo selecciona, ordena y omite.
 */

import type { CvBank, CvBullet } from './bank';
import { CROSS_NOTE_KEY, type CvLang, type CvSelection } from './selection.ts';

const UI = {
  en: { profile: 'PROFILE', experience: 'EXPERIENCE', personalProject: 'PERSONAL PROJECT', skills: 'SKILLS', education: 'EDUCATION', languages: 'LANGUAGES', cv: 'CV', letter: 'Cover letter' },
  es: { profile: 'PERFIL', experience: 'EXPERIENCIA', personalProject: 'PROYECTO PERSONAL', skills: 'HABILIDADES', education: 'FORMACIÓN', languages: 'IDIOMAS', cv: 'CV', letter: 'Carta de presentación' },
} as const;

/** La prosa en español es obligatoria: mejor fallar que mezclar idiomas. */
export class MissingTranslation extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`Missing Spanish translation for "${key}"`);
    this.name = 'MissingTranslation';
    this.key = key;
  }
}

export class UnknownId extends Error {
  readonly id: string;
  constructor(id: string) {
    super(`Unknown id "${id}" in the bank`);
    this.name = 'UnknownId';
    this.id = id;
  }
}

type Localizable = Record<string, unknown>;

export function tr(lang: CvLang, obj: Localizable, key: string, required = false): string {
  if (lang === 'en') return String(obj[key] ?? '');
  const value = obj[`${key}_${lang}`];
  if (typeof value === 'string') return value;
  if (required) throw new MissingTranslation(String(obj.id ?? key));
  return String(obj[key] ?? '');
}

/** Variante del banco por id, o el texto adaptado tal cual. */
export function pickVariant(
  bank: CvBank,
  lang: CvLang,
  base: 'headlineVariants' | 'summaryVariants',
  choice: string | undefined,
): string {
  const key = choice ?? 'default';
  if (!Object.prototype.hasOwnProperty.call(bank[base], key)) return choice ?? '';
  const localized = lang === 'en' ? bank[base] : bank[`${base}_es`];
  const value = localized?.[key];
  if (!value) throw new MissingTranslation(`${base}.${key}`);
  return value;
}

const MONTHS_ES: Record<string, string> = {
  Jan: 'ene.', Feb: 'feb.', Mar: 'mar.', Apr: 'abr.', May: 'may.', Jun: 'jun.',
  Jul: 'jul.', Aug: 'ago.', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'dic.',
};

function localizeDates(lang: CvLang, str: string): string {
  if (lang !== 'es') return str;
  return str
    .replace(/\bPresent\b/g, 'actualidad')
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (m) => MONTHS_ES[m] ?? m);
}

const TEX_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

export function escapeTex(str: string): string {
  return str.replace(/[\\&%$#_{}~^]/g, (c) => TEX_ESCAPES[c] ?? c);
}

/** `**negrita**` (markdown ligero) a `\textbf{…}`, escapando el resto. */
export function texify(str: string): string {
  return str
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => (i % 2 === 1 ? `\\textbf{${escapeTex(part)}}` : escapeTex(part)))
    .join('');
}

function findBullet(bullets: CvBullet[], id: string): CvBullet {
  const b = bullets.find((x) => x.id === id);
  if (!b) throw new UnknownId(id);
  return b;
}

/** `https://www.linkedin.com/in/alguien/` → `linkedin.com/in/alguien`. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
}

function contactLine(bank: CvBank, lang: CvLang): string {
  const { meta } = bank;
  return [
    escapeTex(tr(lang, meta, 'location')),
    `\\href{tel:${meta.phone.replace(/\s/g, '')}}{${escapeTex(meta.phone)}}`,
    `\\href{mailto:${meta.email}}{${escapeTex(meta.email)}}`,
    `\\href{${meta.linkedin}}{${escapeTex(displayUrl(meta.linkedin))}}`,
    `\\href{${meta.github}}{${escapeTex(displayUrl(meta.github))}}`,
  ].join('\\cvsep ');
}

export function renderCvBody(bank: CvBank, selection: CvSelection): string {
  const lang: CvLang = selection.lang ?? 'en';
  const ui = UI[lang];
  const lines: string[] = [];
  const { meta } = bank;

  // Algunos ATS usan el título del PDF como nombre del candidato o del archivo.
  const headline = pickVariant(bank, lang, 'headlineVariants', selection.headline);
  const plainHeadline = headline.replace(/\*\*/g, '');
  lines.push(
    `\\hypersetup{pdftitle={${escapeTex(meta.name)} - ${ui.cv}}, pdfauthor={${escapeTex(meta.name)}}, pdfsubject={${escapeTex(plainHeadline)}}, pdflang={${lang}}}`,
  );
  lines.push('\\begin{document}');
  if (lang === 'es') lines.push('\\frenchspacing');

  lines.push(`\\cvheader{${escapeTex(meta.name)}}{${texify(headline)}}{${contactLine(bank, lang)}}`);
  lines.push('');

  const summary = pickVariant(bank, lang, 'summaryVariants', selection.summary);
  lines.push(`\\section{${escapeTex(ui.profile)}}`);
  lines.push(texify(summary));
  lines.push('');

  lines.push(`\\section{${escapeTex(ui.experience)}}`);
  lines.push('');

  const expSelection = selection.experience ?? {};
  bank.experience.forEach((job, jobIdx) => {
    const jobSel = expSelection[job.id];
    if (jobSel === null) return; // empresa entera omitida

    if (jobIdx > 0) lines.push('\\vspace{9pt}');
    lines.push(
      `\\job{${texify(tr(lang, job, 'role'))}}{${texify(job.company)}}{${localizeDates(lang, job.dates)}}{${escapeTex(tr(lang, job, 'location'))}}`,
    );
    lines.push('');

    for (const proj of job.projects) {
      const bulletIds = jobSel?.[proj.id];
      if (!Array.isArray(bulletIds) || bulletIds.length === 0) continue; // cliente omitido
      lines.push(
        `\\client{${texify(tr(lang, proj, 'client'))}}{${texify(tr(lang, proj, 'role'))}}{${localizeDates(lang, proj.years)}}`,
      );
      lines.push('\\begin{itemize}');
      for (const id of bulletIds) {
        const bullet = findBullet(proj.bullets, id);
        lines.push(`  \\item ${texify(tr(lang, bullet, 'text', true))}`);
      }
      lines.push('\\end{itemize}');
      lines.push('');
    }

    if (job.crossProjectNote && jobSel && jobSel[CROSS_NOTE_KEY] !== false) {
      const note = { id: `crossProjectNote.${job.id}`, ...job.crossProjectNote };
      lines.push(`\\jobnote{${texify(tr(lang, note, 'text', true))}}`);
      lines.push('');
    }
  });

  if (selection.personalProject && selection.personalProject.length > 0) {
    const pp = bank.personalProject;
    lines.push(`\\section{${escapeTex(ui.personalProject)}}`);
    lines.push(`\\client{${texify(pp.name)}}{${texify(tr(lang, pp, 'subtitle'))}}{${localizeDates(lang, pp.dates)}}`);
    lines.push('\\begin{itemize}');
    for (const id of selection.personalProject) {
      const bullet = findBullet(pp.bullets, id);
      lines.push(`  \\item ${texify(tr(lang, bullet, 'text', true))}`);
    }
    lines.push('\\end{itemize}');
    lines.push('');
  }

  if (selection.skills) {
    lines.push(`\\section{${escapeTex(ui.skills)}}`);
    for (const groupSel of selection.skills) {
      const group = bank.skillGroups.find((g) => g.id === groupSel.id);
      if (!group) throw new UnknownId(groupSel.id);
      const items = groupSel.items ?? group.items;
      const unknown = items.find((it) => !group.items.includes(it));
      if (unknown) throw new UnknownId(unknown);
      const labels = lang === 'es' ? (group.itemLabels_es ?? {}) : {};
      const shown = items.map((it) => labels[it] ?? it);
      lines.push(`\\skillgroup{${texify(tr(lang, group, 'label'))}}{${escapeTex(shown.join(', '))}}`);
    }
    lines.push('');
  }

  lines.push(`\\section{${escapeTex(ui.education)}}`);
  for (const ed of bank.education) {
    lines.push(`\\entry{${texify(tr(lang, ed, 'title'))}}{${texify(tr(lang, ed, 'place'))}}{${localizeDates(lang, ed.dates)}}`);
  }
  lines.push('');

  // Idiomas en sección propia para que el ATS no los confunda con estudios.
  lines.push(`\\section{${escapeTex(ui.languages)}}`);
  lines.push(
    bank.languages.map((l) => `\\cvlang{${texify(tr(lang, l, 'name'))}}{${texify(tr(lang, l, 'level'))}}`).join('\\cvlangsep '),
  );
  lines.push('');

  if (selection.includePreviousExperience && bank.previousExperience) {
    const prev = { id: 'previousExperience', ...bank.previousExperience };
    lines.push(`\\jobnote{${texify(tr(lang, prev, 'text', true))}}`);
    lines.push('');
  }

  lines.push('\\end{document}');
  lines.push('');
  return lines.join('\n');
}

/**
 * Cuerpo de la carta. El texto es el que escribe el modelo y edita el dueño:
 * párrafos separados por una línea en blanco, el primero el saludo y el último
 * la despedida. La firma con los datos de contacto la añade la plantilla.
 */
export function renderLetterBody(bank: CvBank, letterText: string, lang: CvLang): string {
  const ui = UI[lang];
  const { meta } = bank;
  const paragraphs = letterText
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
  if (paragraphs.length === 0) throw new Error('The cover letter is empty');

  const lines: string[] = [];
  lines.push(
    `\\hypersetup{pdftitle={${escapeTex(meta.name)} - ${escapeTex(ui.letter)}}, pdfauthor={${escapeTex(meta.name)}}, pdflang={${lang}}}`,
  );
  lines.push('\\begin{document}');
  if (lang === 'es') lines.push('\\frenchspacing');
  paragraphs.forEach((p, i) => {
    const isLast = i === paragraphs.length - 1;
    lines.push(isLast ? `${texify(p)}\\\\` : texify(p));
    if (!isLast) lines.push('');
  });
  lines.push(`${escapeTex(meta.name)}\\\\`);
  lines.push(`${escapeTex(meta.phone)}\\\\`);
  lines.push(escapeTex(displayUrl(meta.linkedin)));
  lines.push('\\end{document}');
  lines.push('');
  return lines.join('\n');
}
