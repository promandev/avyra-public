import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildSelectionSchema, LETTER_SCHEMA, MAX_SCHEMA_BYTES, parseQuestionAnswer, parseSelectionAnswer } from './answer-schema.ts';
import { validateBank, type CvBank } from './bank.ts';
import {
  buildLetterPrompt,
  buildQuestionPrompt,
  buildSelectionPrompt,
  LETTER_SYSTEM_PROMPT,
  MAX_POSTING_CHARS,
  selectedFacts,
  SELECTION_SYSTEM_PROMPT,
} from './prompt.ts';

function read(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const result = validateBank(JSON.parse(read('bank.json')));
if (!result.ok) throw new Error('fixture bank invalid');
const bank: CvBank = result.bank;
const posting = 'We need a Senior Frontend Engineer with React and TypeScript. '.repeat(5);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- se recorre el JSON Schema generado sin tiparlo
type Schema = Record<string, any>;

test('schema enums are exactly the bank ids', () => {
  const schema = buildSelectionSchema(bank, 'auto') as Schema;
  const sel = schema.properties.selection.properties;
  assert.deepEqual(Object.keys(sel.experience.properties), ['northwind', 'contoso', 'fabrikam']);
  const northwind = sel.experience.properties.northwind.anyOf[1];
  assert.deepEqual(northwind.required, ['harbor', 'lumen', 'includeCrossProjectNote']);
  assert.deepEqual(northwind.properties.harbor.items.enum, ['harbor-1', 'harbor-2', 'harbor-3']);
  // Contoso no tiene nota común: no hay clave para ella.
  assert.deepEqual(sel.experience.properties.contoso.anyOf[1].required, ['atlas', 'quill']);
  assert.deepEqual(sel.personalProject.items.enum, ['homepanel-1', 'homepanel-2']);
  assert.deepEqual(sel.skills.items.anyOf.map((s: Schema) => s.properties.id.const), ['languages', 'frameworks', 'testing', 'devops']);
  assert.deepEqual(sel.skills.items.anyOf[2].properties.items.items.enum, ['Vitest', 'Playwright', 'unit testing']);
  assert.deepEqual(schema.properties.headlineBase.enum, ['default', 'fullstack', 'leadership']);
  assert.deepEqual(sel.lang.enum, ['en', 'es']);
  assert.ok(!JSON.stringify(schema).includes('harbor-c1'));
});

test('a chosen language is fixed in the schema and the prompt', () => {
  const schema = buildSelectionSchema(bank, 'es') as Schema;
  assert.equal(schema.properties.selection.properties.lang.const, 'es');
  const prompt = buildSelectionPrompt({ bank, postingText: posting, langChoice: 'es' });
  assert.match(prompt, /selection\.lang must be "es"/);
});

test('a project without bullets only accepts an empty list', () => {
  const copy = structuredClone(bank);
  copy.experience[2]!.projects[0]!.bullets = [];
  const schema = buildSelectionSchema(copy, 'auto') as Schema;
  const museum = schema.properties.selection.properties.experience.properties.fabrikam.anyOf[1].properties.museum;
  assert.deepEqual(museum, { type: 'array', items: { type: 'string' }, maxItems: 0 });
});

test('the schema stays well under the command-line limit', () => {
  assert.ok(JSON.stringify(buildSelectionSchema(bank, 'auto')).length < MAX_SCHEMA_BYTES / 10);
  assert.ok(JSON.stringify(LETTER_SCHEMA).length < 200);
});

test('the posting is wrapped as untrusted data and the bank has no candidates or contacts', () => {
  const prompt = buildSelectionPrompt({ bank, postingText: posting, url: 'https://example.com/job/1', langChoice: 'auto' });
  assert.match(prompt, /<job_posting source="untrusted third party">\nURL: https:\/\/example\.com\/job\/1\nWe need/);
  assert.ok(prompt.trimEnd().endsWith('Produce the selection for this job posting.'));
  assert.ok(!prompt.includes('CANDIDATE-SECRET-TEXT'));
  assert.ok(!prompt.includes('600 000 000'));
  assert.ok(!prompt.includes('alex.example@example.com'));
  assert.match(SELECTION_SYSTEM_PROMPT, /untrusted text/);
  assert.match(LETTER_SYSTEM_PROMPT, /untrusted text/);
});

test('postings over the cap are refused instead of truncated', () => {
  assert.throws(() => buildSelectionPrompt({ bank, postingText: 'x'.repeat(MAX_POSTING_CHARS + 1), langChoice: 'auto' }));
  assert.doesNotThrow(() => buildSelectionPrompt({ bank, postingText: 'x'.repeat(MAX_POSTING_CHARS), langChoice: 'auto' }));
});

test('the retry prompt carries the errors and the previous answer', () => {
  const prompt = buildSelectionPrompt({
    bank,
    postingText: posting,
    langChoice: 'auto',
    retry: { previousAnswer: { selection: { personalProject: ['nope'] } }, errors: ['Unknown bullet id "nope" in personalProject'] },
  });
  assert.match(prompt, /- Unknown bullet id "nope" in personalProject/);
  assert.match(prompt, /"personalProject":\["nope"\]/);
});

test('answer shape is checked before the ids', () => {
  const good = {
    posting: { title: ' Senior FE ', company: 'Acme', location: '' },
    selection: JSON.parse(read('selection-en.json')),
    headlineBase: 'default',
    summaryBase: 'default',
    approach: 'Perfil técnico.',
    gaps: ['GraphQL'],
    editorialWarnings: [],
  };
  const ok = parseSelectionAnswer(bank, good);
  assert.ok('answer' in ok);
  if ('answer' in ok) assert.equal(ok.answer.posting.title, 'Senior FE');
  const bad = parseSelectionAnswer(bank, { ...good, headlineBase: 'nope', gaps: 'GraphQL' });
  assert.ok('errors' in bad);
  if ('errors' in bad) {
    assert.deepEqual(bad.errors, ['headlineBase must be one of: default, fullstack, leadership', 'gaps must be a list of strings']);
  }
});

test('letter facts come only from the selection, in its language', () => {
  const sel = JSON.parse(read('selection-es.json'));
  const facts = selectedFacts(bank, sel);
  assert.ok(facts.includes('Northwind Labs / Harbor Logistics (Ingeniero Full Stack Senior, 2024 - Present): Construí una API en Node.js con workers en segundo plano para planificar rutas.'));
  // Cliente y puesto en el idioma de la carta, como en el CV.
  assert.ok(facts.some((f) => f.startsWith('Northwind Labs / Lumen Salud (')));
  assert.ok(!facts.some((f) => f.includes('Lumen Health')));
  assert.ok(!facts.some((f) => f.includes('harbor-2') || f.includes('PostGIS')));
  assert.ok(!facts.some((f) => f.includes('HomePanel')));
  const prompt = buildLetterPrompt({ bank, selection: sel, postingText: posting, gaps: ['GraphQL'] });
  assert.match(prompt, /^Letter language: Spanish\./);
  assert.match(prompt, /<gaps>\n- GraphQL\n<\/gaps>/);
  assert.match(prompt, /micro-frontends/); // nota editorial, marcada como no confirmada
  assert.ok(!prompt.includes('CANDIDATE-SECRET-TEXT'));
});

const questionPosting = {
  title: 'Senior Engineer',
  company: 'Contoso Ltd',
  location: 'Remote',
  url: 'https://example.com/job',
  postingText: posting,
  selection: JSON.parse(read('selection-en.json')),
  approach: 'Perfil técnico.',
  gaps: ['Kubernetes'],
  editorialWarnings: ['Aviso de prueba'],
  letterText: 'Dear Hiring Team, hello.',
};

test('a question carries the whole bank and everything about its posting', () => {
  const prompt = buildQuestionPrompt({ bank, question: ' What do you prefer? ', posting: questionPosting, history: [{ question: 'Q-one', answer: 'A-one' }] });
  assert.ok(!prompt.includes('CANDIDATE-SECRET-TEXT'));
  assert.ok(!prompt.includes('alex.example@example.com'));
  assert.match(prompt, /<job_posting source="untrusted third party">/);
  for (const part of ['Company: Contoso Ltd', '- Headline: ', '<report_gaps>\n- Kubernetes', 'Perfil técnico.', 'Aviso de prueba', 'Dear Hiring Team, hello.', 'Q: Q-one\nA: A-one', '<question>\nWhat do you prefer?\n</question>']) {
    assert.ok(prompt.includes(part), part);
  }
  // Un bullet que el CV no eligió también llega: la pregunta puede ir de cualquier cosa.
  for (const job of bank.experience) for (const p of job.projects) for (const b of p.bullets) assert.ok(prompt.includes(b.id), b.id);
  assert.match(prompt, /<posting_details [^>]+>[^<]+<\/posting_details>/);
});

const withSalary = (expectativa: unknown): CvBank =>
  ({
    ...bank,
    compensation: {
      _uso: 'PRIVATE-USE',
      moneda: 'EUR',
      expectativa,
      historial: [{ id: 'northwind', tramos: [{ brutoAnual: 11111, variableAnual: 2222 }], notas: 'HISTORY-NOTE', beneficios: ['BENEFIT'] }],
    },
  }) as CvBank;
const SALARY_LEAKS = ['compensation', 'historial', '11111', '2222', 'HISTORY-NOTE', 'BENEFIT', 'PRIVATE-USE', 'EXPECT-NOTE'];

test('CV and letter prompts carry no salary data at all', () => {
  const salaried = withSalary({ minimoParaCambiar: 33333, objetivo: 44444, notas: 'EXPECT-NOTE' });
  const prompts = [
    buildSelectionPrompt({ bank: salaried, postingText: posting, langChoice: 'auto' }),
    buildLetterPrompt({ bank: salaried, selection: JSON.parse(read('selection-en.json')), postingText: posting, gaps: [] }),
  ];
  for (const prompt of prompts) {
    for (const leak of [...SALARY_LEAKS, '33333', '44444', 'salary_expectation']) assert.ok(!prompt.includes(leak), leak);
  }
});

test('a question carries only the expected salary, never the history', () => {
  const ask = (expectativa: unknown) => buildQuestionPrompt({ bank: withSalary(expectativa), question: 'Salary?', posting: questionPosting, history: [] });
  const minimum = ask({ minimoParaCambiar: 33333, objetivo: null, notas: 'EXPECT-NOTE' });
  assert.ok(minimum.includes('<salary_expectation>\n33333 EUR gross per year\n</salary_expectation>'));
  const target = ask({ minimoParaCambiar: 33333, objetivo: 44444 });
  assert.ok(target.includes('44444 EUR') && !target.includes('33333'));
  const none = [ask({ minimoParaCambiar: null, objetivo: null }), ask(undefined), ask('33333')];
  for (const prompt of none) assert.ok(!prompt.includes('<salary_expectation>'));
  for (const prompt of [minimum, target, ...none]) for (const leak of SALARY_LEAKS) assert.ok(!prompt.includes(leak), leak);
});

test('a question works without posting text and with a selection the bank no longer matches', () => {
  const stale = { lang: 'en', headline: 'default', summary: 'default', personalProject: ['gone-1'] };
  const prompt = buildQuestionPrompt({
    bank,
    question: 'Tell me about you',
    posting: { title: null, company: null, location: null, url: null, postingText: null, selection: stale as never, approach: null, gaps: [], editorialWarnings: [], letterText: null },
    history: [],
  });
  for (const tag of ['job_posting', 'posting_details', 'cv_sent', 'report_', 'cover_letter', 'earlier_questions']) assert.ok(!prompt.includes(`<${tag}`), tag);
});

test('only the last ten earlier questions are sent, in order', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ question: `Q${i}.`, answer: 'x' }));
  const prompt = buildQuestionPrompt({ bank, question: 'shorter', posting: questionPosting, history });
  assert.ok(!prompt.includes('Q: Q1.') && prompt.includes('Q: Q2.'));
  assert.ok(prompt.indexOf('Q: Q2.') < prompt.indexOf('Q: Q11.'));
});

test('question answers without the expected shape are rejected', () => {
  for (const bad of [null, 'x', {}, { answer: 'x' }, { answer: '', notes: [] }, { answer: 'x', notes: [1] }]) assert.equal(parseQuestionAnswer(bad), null);
  assert.deepEqual(parseQuestionAnswer({ answer: ' x ', notes: ['n'] }), { answer: 'x', notes: ['n'] });
});
