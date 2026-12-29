import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildFactsPrompt, FACTS_SCHEMA, parseFacts } from './facts.ts';

const good = {
  company: ' Contoso Ltd ',
  location: 'Madrid',
  workMode: '',
  salary: '',
  technologies: ['React', ' React ', '', 'Node.js (deseable)'],
  highlights: ['Contrato indefinido.'],
};

test('facts are trimmed, without repeated or empty items', () => {
  assert.deepEqual(parseFacts(good), { ...good, company: 'Contoso Ltd', technologies: ['React', 'Node.js (deseable)'] });
});

test('lists and texts have a limit', () => {
  const facts = parseFacts({ ...good, salary: 'x'.repeat(500), technologies: Array.from({ length: 60 }, (_, i) => `T${i}`), highlights: Array.from({ length: 20 }, (_, i) => `H${i}`) });
  assert.equal(facts?.salary.length, 200);
  assert.equal(facts?.technologies.length, 25);
  assert.equal(facts?.highlights.length, 8);
});

test('an answer without the expected shape, or with nothing in it, is rejected', () => {
  const empty = { company: '', location: '', workMode: '', salary: ' ', technologies: [], highlights: [''] };
  for (const bad of [null, 'x', {}, { ...good, salary: null }, { ...good, technologies: 'React' }, { ...good, highlights: [1] }, empty]) {
    assert.equal(parseFacts(bad), null);
  }
});

test('the posting goes marked as untrusted and the schema asks for every field', () => {
  const prompt = buildFactsPrompt('Senior engineer', 'https://example.com/job');
  assert.match(prompt, /<job_posting source="untrusted third party">\nURL: https:\/\/example\.com\/job\nSenior engineer\n<\/job_posting>/);
  assert.deepEqual(FACTS_SCHEMA.required, ['company', 'location', 'workMode', 'salary', 'technologies', 'highlights']);
});
