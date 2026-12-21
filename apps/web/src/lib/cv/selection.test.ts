import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { validateBank, type CvBank } from './bank.ts';
import { isVariant, selectedBulletCount, validateSelection } from './selection.ts';

function load(name: string) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}
const result = validateBank(load('bank.json'));
if (!result.ok) throw new Error('fixture bank invalid');
const bank: CvBank = result.bank;

test('the synthetic selections are valid', () => {
  assert.deepEqual(validateSelection(bank, load('selection-en.json')), []);
  assert.deepEqual(validateSelection(bank, load('selection-es.json')), []);
});

test('an unknown bullet id is reported with its project', () => {
  const sel = load('selection-en.json');
  sel.experience.northwind.harbor.push('harbor-9');
  assert.deepEqual(validateSelection(bank, sel), ['Unknown bullet id "harbor-9" in project "harbor"']);
});

test('a bullet from another project is not accepted', () => {
  const sel = load('selection-en.json');
  sel.experience.northwind.harbor = ['lumen-1'];
  assert.deepEqual(validateSelection(bank, sel), ['Unknown bullet id "lumen-1" in project "harbor"']);
});

test('a candidate id is never a valid bullet', () => {
  const sel = load('selection-en.json');
  sel.experience.northwind.harbor = ['harbor-c1'];
  assert.deepEqual(validateSelection(bank, sel), ['Unknown bullet id "harbor-c1" in project "harbor"']);
});

test('unknown companies, projects, skill groups and skills are reported', () => {
  const sel = load('selection-en.json');
  sel.experience.initech = { core: ['x'] };
  sel.experience.contoso.zeta = ['atlas-1'];
  sel.skills.push({ id: 'cooking' });
  sel.skills[1].items.push('COBOL');
  assert.deepEqual(validateSelection(bank, sel).sort(), [
    'Unknown company id "initech"',
    'Unknown project id "zeta" in company "contoso"',
    'Unknown skill "COBOL" in group "languages"',
    'Unknown skill group "cooking"',
  ].sort());
});

test('null drops a company and repeated ids are rejected', () => {
  const sel = load('selection-en.json');
  sel.experience.contoso = null;
  assert.deepEqual(validateSelection(bank, sel), []);
  sel.personalProject = ['homepanel-1', 'homepanel-1'];
  assert.deepEqual(validateSelection(bank, sel), ['Bullet id "homepanel-1" repeated in personalProject']);
});

test('wrong types are rejected', () => {
  assert.deepEqual(validateSelection(bank, []), ['The selection must be an object']);
  assert.deepEqual(validateSelection(bank, { lang: 'fr', headline: '', experience: { northwind: 'all' } }), [
    'Unsupported lang "fr" (use "en" or "es")',
    'headline must be a non-empty string',
    'experience.northwind must be an object or null',
  ]);
});

test('headline variants are told apart from adapted text', () => {
  assert.equal(isVariant(bank, 'headlineVariants', 'default'), true);
  assert.equal(isVariant(bank, 'headlineVariants', undefined), true);
  assert.equal(isVariant(bank, 'summaryVariants', 'Engineer with 8 years building web products.'), false);
});

test('bullet count includes personal project bullets', () => {
  assert.equal(selectedBulletCount(load('selection-en.json')), 6);
});
