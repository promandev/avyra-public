import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { validateBank, type CvBank } from './bank.ts';
import { contentDisposition, cvFileName, letterFileName, postingSlug } from './naming.ts';
import {
  displayUrl,
  escapeTex,
  MissingTranslation,
  renderCvBody,
  renderLetterBody,
  texify,
  UnknownId,
} from './render.ts';

function read(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const result = validateBank(JSON.parse(read('bank.json')));
if (!result.ok) throw new Error('fixture bank invalid');
const bank: CvBank = result.bank;

// Las referencias salen del render-cv.mjs original sobre el banco ficticio, con
// el texto de los enlaces de LinkedIn y GitHub ya derivado de sus URLs.
test('English body matches the original renderer', () => {
  assert.equal(renderCvBody(bank, JSON.parse(read('selection-en.json'))), read('expected-en.tex'));
});

test('Spanish body matches the original renderer', () => {
  assert.equal(renderCvBody(bank, JSON.parse(read('selection-es.json'))), read('expected-es.tex'));
});

test('a Spanish render that needs a missing translation fails naming the bullet', () => {
  const sel = JSON.parse(read('selection-es.json'));
  sel.experience.northwind.harbor = ['harbor-3'];
  assert.throws(() => renderCvBody(bank, sel), (err: unknown) => err instanceof MissingTranslation && err.key === 'harbor-3');
});

test('an unknown id never renders', () => {
  const sel = JSON.parse(read('selection-en.json'));
  sel.personalProject = ['nope'];
  assert.throws(() => renderCvBody(bank, sel), UnknownId);
});

test('candidate text never reaches the document', () => {
  const body = renderCvBody(bank, JSON.parse(read('selection-en.json')));
  assert.ok(!body.includes('CANDIDATE-SECRET-TEXT'));
});

test('LaTeX special characters are escaped, backslash included', () => {
  assert.equal(escapeTex('a\\b {c} 50% $5 #1 x_y ~ ^ & z'), 'a\\textbackslash{}b \\{c\\} 50\\% \\$5 \\#1 x\\_y \\textasciitilde{} \\textasciicircum{} \\& z');
  assert.equal(texify('Use **Node.js & co** now'), 'Use \\textbf{Node.js \\& co} now');
});

test('link text is derived from the URLs', () => {
  assert.equal(displayUrl('https://www.linkedin.com/in/someone/'), 'linkedin.com/in/someone');
  assert.equal(displayUrl('http://github.com/someone'), 'github.com/someone');
});

test('the cover letter body keeps paragraphs and appends the signature', () => {
  const body = renderLetterBody(bank, 'Dear Hiring Team,\n\nI build **React** apps\nfor 8 years.\n\nKind regards,', 'en');
  assert.equal(
    body,
    [
      '\\hypersetup{pdftitle={Álex Muñoz Prieto - Cover letter}, pdfauthor={Álex Muñoz Prieto}, pdflang={en}}',
      '\\begin{document}',
      'Dear Hiring Team,',
      '',
      'I build \\textbf{React} apps for 8 years.',
      '',
      'Kind regards,\\\\',
      'Álex Muñoz Prieto\\\\',
      '+34 600 000 000\\\\',
      'linkedin.com/in/alex-example-dev',
      '\\end{document}',
      '',
    ].join('\n'),
  );
  assert.match(renderLetterBody(bank, 'Hola,\n\nSaludos,', 'es'), /\\frenchspacing/);
  assert.throws(() => renderLetterBody(bank, '  \n\n ', 'en'));
});

test('file names follow the toolkit rule and keep accents', () => {
  assert.equal(cvFileName('Álex Muñoz Prieto', 'en', 2026), 'Álex_Muñoz_CV_2026_EN.pdf');
  assert.equal(cvFileName('Álex Muñoz Prieto', 'es', 2027, 'tex'), 'Álex_Muñoz_CV_2027_ES.tex');
  assert.equal(letterFileName('Álex Muñoz Prieto', 'en', 2026), 'Álex_Muñoz_Cover_Letter_2026_EN.pdf');
});

test('downloads carry a UTF-8 file name and an ASCII fallback', () => {
  assert.equal(
    contentDisposition('Álex_Muñoz_CV_2026_EN.pdf'),
    "attachment; filename=\"Alex_Munoz_CV_2026_EN.pdf\"; filename*=UTF-8''%C3%81lex_Mu%C3%B1oz_CV_2026_EN.pdf",
  );
});

test('posting slugs are lowercase ascii with the date', () => {
  assert.equal(postingSlug('Ñandú Tech', 'Senior Ingeniero (React)', new Date('2026-12-21T10:00:00Z')), 'nandu-tech-senior-ingeniero-react-2026-12-21');
  assert.equal(postingSlug(null, undefined, new Date('2026-12-21T10:00:00Z')), 'company-position-2026-12-21');
});
