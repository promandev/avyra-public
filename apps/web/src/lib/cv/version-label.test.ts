import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { CvBank } from './bank.ts';
import { classifyChange, labelOf, nextLabel } from './version-label.ts';

const raw = readFileSync(new URL('./fixtures/bank.json', import.meta.url), 'utf8');
const fixture = (): CvBank => JSON.parse(raw);

function change(edit: (bank: CvBank) => void) {
  const next = fixture();
  edit(next);
  return classifyChange(fixture(), next);
}

test('wording, translations, tags, dates, notes, candidates and order are a patch', () => {
  const cases: Record<string, (b: CvBank) => void> = {
    text: (b) => void (b.experience[0]!.projects[0]!.bullets[0]!.text = 'Another wording'),
    translation: (b) => void (b.experience[0]!.projects[0]!.bullets[0]!.text_es = 'Otra redacción'),
    tags: (b) => void (b.experience[0]!.projects[0]!.bullets[0]!.tags = ['new-tag']),
    dates: (b) => void (b.experience[0]!.dates = '2001 -- 2002'),
    headlineText: (b) => void (b.headlineVariants[Object.keys(b.headlineVariants)[0]!] = 'Another headline'),
    notes: (b) => void (b._editorialNotes = [...(b._editorialNotes ?? []), 'A new note']),
    candidates: (b) => void (b.experience[0]!.projects[0]!.candidates = [{ id: 'new-cand', text: 'Unconfirmed' }]),
    bulletOrder: (b) => void b.experience[0]!.projects[0]!.bullets.reverse(),
    companyOrder: (b) => void b.experience.reverse(),
    skillOrder: (b) => void b.skillGroups[0]!.items.reverse(),
  };
  for (const [name, edit] of Object.entries(cases)) assert.equal(change(edit), 'patch', name);
});

test('adding something that can be selected is a minor, and so is removing it', () => {
  const cases: Record<string, (b: CvBank) => void> = {
    company: (b) => void b.experience.push({ ...structuredClone(b.experience[0]!), id: 'new-co', projects: [] }),
    project: (b) => void b.experience[0]!.projects.push({ id: 'new-project', client: 'X', years: '2020', bullets: [] }),
    bullet: (b) => void b.experience[0]!.projects[0]!.bullets.push({ id: 'new-bullet', text: 'X' }),
    personalBullet: (b) => void b.personalProject.bullets.push({ id: 'new-personal', text: 'X' }),
    skillGroup: (b) => void b.skillGroups.push({ id: 'new-group', label: 'X', items: [] }),
    skill: (b) => void b.skillGroups[0]!.items.push('New skill'),
    headline: (b) => void (b.headlineVariants.brandNew = 'X'),
    summary: (b) => void (b.summaryVariants.brandNew = 'X'),
    education: (b) => void b.education.push({ title: 'New title', place: 'X', dates: '2020' }),
    language: (b) => void b.languages.push({ name: 'Klingon', level: 'A1' }),
  };
  for (const [name, edit] of Object.entries(cases)) {
    assert.equal(change(edit), 'minor', `add ${name}`);
    const bigger = fixture();
    edit(bigger);
    assert.equal(classifyChange(bigger, fixture()), 'minor', `remove ${name}`);
  }
});

test('swapping one bullet for another is a minor even though the count is the same', () => {
  assert.equal(
    change((b) => void (b.experience[0]!.projects[0]!.bullets[0]!.id = 'renamed')),
    'minor',
  );
});

test('each bump resets the numbers to its right', () => {
  assert.equal(nextLabel('1.4.2', 'patch'), '1.4.3');
  assert.equal(nextLabel('1.4.2', 'minor'), '1.5.0');
  assert.equal(nextLabel('1.4.2', 'major'), '2.0.0');
  assert.equal(nextLabel('1.9.9', 'patch'), '1.9.10');
  assert.throws(() => nextLabel('v1', 'patch'), /Invalid bank label/);
});

test('versions saved before labels existed get one from their number', () => {
  assert.equal(labelOf({ version: 1, label: null }), '1.0.0');
  assert.equal(labelOf({ version: 3, label: null }), '1.2.0');
  assert.equal(labelOf({ version: 3, label: '1.0.2' }), '1.0.2');
});
