import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { validateBank, type CvBank } from './bank.ts';
import {
  createCvQueue,
  cvNotification,
  cvQuestionNotification,
  runCvJob,
  type CvFactsJob,
  type CvJob,
  type FactsOutcome,
  type CvJobStore,
  type CvQuestionJob,
  type GeneratedFile,
  type JobOutcome,
  type QuestionOutcome,
  type SelectionRecord,
} from './jobs.ts';
import type { CvSelection } from './selection.ts';
import { createWorkerLock, type ClaudeRequest, type ClaudeResult, type CompileResult, type CvWorker } from './worker.ts';

function read(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const parsedBank = validateBank(JSON.parse(read('bank.json')));
if (!parsedBank.ok) throw new Error('fixture bank invalid');
const bank: CvBank = parsedBank.bank;
const selectionEn: CvSelection = JSON.parse(read('selection-en.json'));
const selectionEs: CvSelection = JSON.parse(read('selection-es.json'));

const POSTING = 'Senior full stack engineer for a logistics platform. '.repeat(10);

function answerFor(selection: CvSelection) {
  return {
    posting: { title: 'Senior Engineer', company: 'Contoso Ltd', location: 'Remote' },
    selection,
    headlineBase: 'default',
    summaryBase: 'default',
    approach: 'Perfil técnico.',
    gaps: ['Kubernetes'],
    editorialWarnings: [],
  };
}

interface Row extends CvJob {
  status: string;
  queuedAt: number;
  errorCode?: string;
  errorDetail?: string;
  record?: SelectionRecord;
  files: GeneratedFile[];
}

interface QuestionRow extends CvQuestionJob {
  status: string;
  outcome?: QuestionOutcome;
}

function makeQuestion(id: string, over: Partial<QuestionRow> = {}): QuestionRow {
  return {
    id,
    postingId: 'p1',
    userId: 'u1',
    question: 'Which technologies do you prefer?',
    posting: {
      title: 'Senior Engineer', company: 'Contoso Ltd', location: 'Remote', url: null, postingText: POSTING,
      selection: selectionEn, approach: 'Perfil técnico.', gaps: ['Kubernetes'], editorialWarnings: [], letterText: null,
    },
    history: [],
    status: 'queued',
    ...over,
  };
}

interface FactsRow extends CvFactsJob {
  outcome?: FactsOutcome;
}

function makeStore(rows: Row[], withBank = true, questions: QuestionRow[] = [], facts: FactsRow[] = []) {
  const statuses: string[] = [];
  const store: CvJobStore & { rows: Row[]; statuses: string[] } = {
    rows,
    statuses,
    async claimNextQuestion() {
      const next = questions.find((q) => q.status === 'queued');
      if (!next) return null;
      next.status = 'answering';
      statuses.push(`${next.id}:answering`);
      return next;
    },
    async finishQuestion(id, outcome) {
      const q = questions.find((x) => x.id === id)!;
      q.status = outcome.ok ? 'ready' : 'failed';
      q.outcome = outcome;
    },
    async claimNext() {
      const next = rows.filter((r) => r.status === 'queued').sort((a, b) => a.queuedAt - b.queuedAt)[0];
      if (!next) return null;
      next.status = 'selecting';
      statuses.push(`${next.id}:selecting`);
      return {
        ...next,
        hasCvPdf: next.files.some((f) => f.kind === 'cv_pdf'),
        hasLetterPdf: next.files.some((f) => f.kind === 'letter_pdf'),
      };
    },
    async nextWithoutFacts() {
      const next = facts.find((f) => !f.outcome) ?? null;
      if (next) statuses.push(`${next.id}:facts`);
      return next;
    },
    async saveFacts(job, outcome) {
      facts.find((f) => f.id === job.id)!.outcome = outcome;
    },
    async setStatus(id, status) {
      rows.find((r) => r.id === id)!.status = status;
      statuses.push(`${id}:${status}`);
    },
    async currentBank() {
      return withBank ? { version: 3, bank } : null;
    },
    async saveSelection(id, record) {
      const row = rows.find((r) => r.id === id)!;
      row.record = record;
      row.selection = record.selection;
    },
    async saveCvRender(id, _data, files) {
      const row = rows.find((r) => r.id === id)!;
      row.files = [...row.files.filter((f) => !f.kind.startsWith('cv_')), ...files];
    },
    async saveLetter(id, text, files) {
      const row = rows.find((r) => r.id === id)!;
      row.letterText = text;
      row.files = [...row.files.filter((f) => !f.kind.startsWith('letter_')), ...files];
    },
    async finish(id, outcome) {
      const row = rows.find((r) => r.id === id)!;
      row.status = outcome.ok ? 'ready' : 'failed';
      if (!outcome.ok) {
        row.errorCode = outcome.code;
        row.errorDetail = outcome.detail;
      }
    },
    async failInterrupted() {
      let n = 0;
      for (const r of rows) {
        if (r.status === 'selecting' || r.status === 'rendering') {
          r.status = 'failed';
          r.errorCode = 'interrupted';
          n++;
        }
      }
      return n;
    },
  };
  return store;
}

function makeRow(id: string, over: Partial<Row> = {}): Row {
  return {
    id,
    userId: 'u1',
    title: null,
    company: null,
    location: null,
    url: null,
    postingText: POSTING,
    langChoice: 'auto',
    selection: null,
    gaps: null,
    letterRequested: false,
    letterText: null,
    hasCvPdf: false,
    hasLetterPdf: false,
    status: 'queued',
    queuedAt: 1,
    files: [],
    ...over,
  };
}

function makeWorker(answers: ClaudeResult[], compiles: CompileResult[] = []) {
  const prompts: ClaudeRequest[] = [];
  const compiled: { kind: string; body: string }[] = [];
  const worker: CvWorker & { prompts: typeof prompts; compiled: typeof compiled } = {
    prompts,
    compiled,
    async claude(input) {
      prompts.push(input);
      const next = answers.shift();
      if (!next) throw new Error('unexpected model call');
      return next;
    },
    async compile(input) {
      compiled.push(input);
      return compiles.shift() ?? { ok: true, tex: `% full\n${input.body}`, pdf: Buffer.from('%PDF-fake') };
    },
    async health() {
      return { ok: true, busy: false, model: 'opus', hasToken: true, versions: { claude: null, tectonic: null } };
    },
  };
  return worker;
}

function deps(store: CvJobStore, worker: CvWorker, extra: Partial<Parameters<typeof runCvJob>[1]> = {}) {
  return {
    store,
    worker,
    lock: createWorkerLock(),
    now: () => new Date('2026-12-21T10:00:00Z'),
    sleep: async () => {},
    ...extra,
  };
}

async function runOne(store: ReturnType<typeof makeStore>, worker: CvWorker, extra = {}) {
  const job = await store.claimNext();
  assert.ok(job);
  const outcome = await runCvJob(job, deps(store, worker, extra));
  await store.finish(job.id, outcome);
  return outcome;
}

test('a valid answer is rendered and the posting ends ready', async () => {
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([{ ok: true, output: answerFor(selectionEn), models: ['opus'] }]);
  const outcome = await runOne(store, worker);
  assert.deepEqual(outcome, { ok: true });
  const row = store.rows[0]!;
  assert.equal(row.status, 'ready');
  assert.deepEqual(row.files.map((f) => f.fileName).sort(), ['Álex_Muñoz_CV_2026_EN.pdf', 'Álex_Muñoz_CV_2026_EN.tex']);
  assert.equal(row.record?.title, 'Senior Engineer');
  assert.equal(row.record?.bankVersion, 3);
  assert.deepEqual(row.record?.gaps, ['Kubernetes']);
  assert.deepEqual(store.statuses, ['p1:selecting', 'p1:rendering']);
  // Ni los candidatos ni el contacto viajan al modelo; la oferta va marcada.
  assert.ok(!worker.prompts[0]!.prompt.includes('CANDIDATE-SECRET-TEXT'));
  assert.ok(!worker.prompts[0]!.prompt.includes('alex.example@example.com'));
  assert.match(worker.prompts[0]!.prompt, /<job_posting source="untrusted third party">/);
  assert.ok(!worker.compiled[0]!.body.includes('CANDIDATE-SECRET-TEXT'));
});

test('what the owner typed wins over what the model read', async () => {
  const store = makeStore([makeRow('p1', { title: 'Mi título', company: null })]);
  const worker = makeWorker([{ ok: true, output: answerFor(selectionEn), models: [] }]);
  await runOne(store, worker);
  assert.equal(store.rows[0]!.record?.title, 'Mi título');
  assert.equal(store.rows[0]!.record?.company, 'Contoso Ltd');
});

test('an invalid answer is retried once with the errors and then accepted', async () => {
  const bad = structuredClone(selectionEn);
  bad.experience!.northwind!.harbor = ['harbor-1', 'made-up-bullet'];
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([
    { ok: true, output: answerFor(bad), models: [] },
    { ok: true, output: answerFor(selectionEn), models: [] },
  ]);
  const outcome = await runOne(store, worker);
  assert.deepEqual(outcome, { ok: true });
  assert.equal(worker.prompts.length, 2);
  assert.match(worker.prompts[1]!.prompt, /Unknown bullet id "made-up-bullet"/);
  assert.equal(store.rows[0]!.status, 'ready');
});

test('an answer invalid twice fails without compiling anything', async () => {
  const bad = structuredClone(selectionEn);
  bad.experience!.northwind!.harbor = ['made-up-bullet'];
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([
    { ok: true, output: answerFor(bad), models: [] },
    { ok: true, output: answerFor(bad), models: [] },
  ]);
  const outcome = await runOne(store, worker);
  assert.equal(outcome.ok, false);
  assert.equal(store.rows[0]!.errorCode, 'invalid_answer');
  assert.match(store.rows[0]!.errorDetail ?? '', /made-up-bullet/);
  assert.equal(worker.compiled.length, 0);
  assert.equal(store.rows[0]!.files.length, 0);
});

test('a forced language that the model ignores is rejected', async () => {
  const store = makeStore([makeRow('p1', { langChoice: 'es' })]);
  const worker = makeWorker([
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: true, output: answerFor(selectionEs), models: [] },
  ]);
  await runOne(store, worker);
  assert.match(worker.prompts[1]!.prompt, /selection.lang must be "es"/);
  assert.ok(store.rows[0]!.files.some((f) => f.fileName === 'Álex_Muñoz_CV_2026_ES.pdf'));
});

test('the plan usage limit fails with its own code', async () => {
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([{ ok: false, code: 'usage_limit', message: 'limit reached' }]);
  await runOne(store, worker);
  assert.equal(store.rows[0]!.status, 'failed');
  assert.equal(store.rows[0]!.errorCode, 'usage_limit');
  assert.equal(worker.compiled.length, 0);
});

test('a compile error keeps the selection and reports the LaTeX log', async () => {
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker(
    [{ ok: true, output: answerFor(selectionEn), models: [] }],
    [{ ok: false, code: 'compile_error', message: 'LaTeX compilation failed', log: '! Undefined control sequence.' }],
  );
  await runOne(store, worker);
  assert.equal(store.rows[0]!.errorCode, 'compile_error');
  assert.match(store.rows[0]!.errorDetail ?? '', /Undefined control sequence/);
  assert.ok(store.rows[0]!.selection, 'the selection is kept for a retry');
});

test('a retry after a compile error only renders again', async () => {
  const store = makeStore([makeRow('p1', { selection: selectionEn, gaps: [] })]);
  const worker = makeWorker([]);
  const outcome = await runOne(store, worker);
  assert.deepEqual(outcome, { ok: true });
  assert.equal(worker.prompts.length, 0);
  assert.equal(worker.compiled.length, 1);
});

test('a Spanish render with a missing translation fails naming the bullet', async () => {
  const sel = structuredClone(selectionEs);
  sel.experience!.northwind!.harbor = ['harbor-3'];
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([{ ok: true, output: answerFor(sel), models: [] }]);
  await runOne(store, worker);
  assert.equal(store.rows[0]!.errorCode, 'missing_translation');
  assert.equal(store.rows[0]!.errorDetail, 'harbor-3');
  assert.equal(worker.compiled.length, 0);
});

test('without a bank the job fails before calling the model', async () => {
  const store = makeStore([makeRow('p1')], false);
  const worker = makeWorker([]);
  await runOne(store, worker);
  assert.equal(store.rows[0]!.errorCode, 'no_bank');
});

test('a requested letter is written from the selected facts and compiled', async () => {
  const store = makeStore([makeRow('p1', { letterRequested: true })]);
  const worker = makeWorker([
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: true, output: { letter: 'Dear Hiring Team,\n\nHello.\n\nKind regards,' }, models: [] },
  ]);
  await runOne(store, worker);
  const row = store.rows[0]!;
  assert.equal(row.status, 'ready');
  assert.equal(row.letterText, 'Dear Hiring Team,\n\nHello.\n\nKind regards,');
  assert.ok(row.files.some((f) => f.fileName === 'Álex_Muñoz_Cover_Letter_2026_EN.pdf'));
  assert.match(worker.prompts[1]!.prompt, /<gaps>\n- Kubernetes/);
  assert.equal(worker.compiled[1]!.kind, 'letter');
});

test('a letter asked for later runs only the letter', async () => {
  const cvPdf: GeneratedFile = { kind: 'cv_pdf', fileName: 'x.pdf', mime: 'application/pdf', bytes: Buffer.from('x') };
  const store = makeStore([makeRow('p1', { selection: selectionEn, gaps: [], letterRequested: true, files: [cvPdf] })]);
  const worker = makeWorker([{ ok: true, output: { letter: 'Dear Hiring Team,\n\nHi.\n\nKind regards,' }, models: [] }]);
  await runOne(store, worker);
  assert.equal(worker.prompts.length, 1);
  assert.equal(worker.prompts[0]!.system.startsWith('You write a short cover letter'), true);
  assert.deepEqual(worker.compiled.map((c) => c.kind), ['letter']);
  assert.ok(store.rows[0]!.files.includes(cvPdf), 'the CV files stay');
});

test('a busy worker is waited for instead of failing', async () => {
  const store = makeStore([makeRow('p1')]);
  const worker = makeWorker([
    { ok: false, code: 'busy', message: 'busy' },
    { ok: true, output: answerFor(selectionEn), models: [] },
  ]);
  let slept = 0;
  await runOne(store, worker, { sleep: async () => void slept++ });
  assert.equal(slept, 1);
  assert.equal(store.rows[0]!.status, 'ready');
});

test('jobs run one at a time in queue order and each one notifies', async () => {
  const store = makeStore([makeRow('late', { queuedAt: 2 }), makeRow('early', { queuedAt: 1 })]);
  const worker = makeWorker([
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: false, code: 'timeout', message: 'slow' },
  ]);
  const notified: { id: string; outcome: JobOutcome }[] = [];
  const queue = createCvQueue(deps(store, worker, { notify: async (job: CvJob, outcome: JobOutcome) => void notified.push({ id: job.id, outcome }) }));
  await queue.kick();
  assert.deepEqual(notified.map((n) => n.id), ['early', 'late']);
  assert.equal(store.rows.find((r) => r.id === 'early')!.status, 'ready');
  assert.equal(store.rows.find((r) => r.id === 'late')!.errorCode, 'timeout');
  const payload = cvNotification({ id: 'early', title: 'Senior Engineer', company: 'Contoso Ltd' }, notified[0]!.outcome);
  assert.equal(payload.url, '/dashboard/cv/early');
  assert.match(payload.body, /Senior Engineer · Contoso Ltd/);
});

test('a kick while the queue runs is picked up in the same run', async () => {
  const store = makeStore([makeRow('a')]);
  const worker = makeWorker([
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: true, output: answerFor(selectionEn), models: [] },
  ]);
  const holder: { queue?: ReturnType<typeof createCvQueue> } = {};
  const realClaim = store.claimNext.bind(store);
  let injected = false;
  store.claimNext = async () => {
    const job = await realClaim();
    if (job && !injected) {
      injected = true;
      store.rows.push(makeRow('b', { queuedAt: 5 }));
      void holder.queue?.kick();
    }
    return job;
  };
  holder.queue = createCvQueue(deps(store, worker));
  await holder.queue.kick();
  assert.deepEqual(store.rows.map((r) => r.status), ['ready', 'ready']);
});

test('jobs interrupted by a restart are marked failed before the queue starts', async () => {
  const store = makeStore([makeRow('stuck', { status: 'selecting' }), makeRow('next', { queuedAt: 3 })]);
  const worker = makeWorker([{ ok: true, output: answerFor(selectionEn), models: [] }]);
  await createCvQueue(deps(store, worker)).start();
  assert.equal(store.rows[0]!.status, 'failed');
  assert.equal(store.rows[0]!.errorCode, 'interrupted');
  assert.equal(store.rows[1]!.status, 'ready');
});

test('a question is answered before a queued posting and leaves its own posting alone', async () => {
  const asked = makeRow('p1', { status: 'ready', selection: selectionEn });
  const q = makeQuestion('q1');
  const store = makeStore([asked, makeRow('waiting')], true, [q]);
  const worker = makeWorker([
    { ok: true, output: { answer: ' TypeScript and React. ', notes: ['Preferencia deducida.', ' '] }, models: [] },
    { ok: true, output: answerFor(selectionEn), models: [] },
  ]);
  const notified: string[] = [];
  await createCvQueue(deps(store, worker, { notifyQuestion: async (job: CvQuestionJob) => void notified.push(job.id) })).kick();
  assert.deepEqual(q.outcome, { ok: true, answer: 'TypeScript and React.', notes: ['Preferencia deducida.'], bankVersion: 3 });
  assert.equal(store.statuses[0], 'q1:answering');
  assert.ok(!store.statuses.some((s) => s.startsWith('p1:')));
  assert.equal(asked.status, 'ready');
  assert.equal(store.rows[1]!.status, 'ready');
  assert.deepEqual(notified, ['q1']);
});

test('a question asked while a CV is generated runs before the next posting', async () => {
  const questions: QuestionRow[] = [];
  const store = makeStore([makeRow('a', { queuedAt: 1 }), makeRow('b', { queuedAt: 2 })], true, questions);
  const worker = makeWorker([
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: true, output: { answer: 'Yes.', notes: [] }, models: [] },
    { ok: true, output: answerFor(selectionEn), models: [] },
  ]);
  const save = store.saveSelection.bind(store);
  store.saveSelection = async (id, record) => {
    if (id === 'a') questions.push(makeQuestion('q1'));
    await save(id, record);
  };
  await createCvQueue(deps(store, worker)).kick();
  assert.deepEqual(store.statuses, ['a:selecting', 'a:rendering', 'q1:answering', 'b:selecting', 'b:rendering']);
});

test('question failures keep a readable code', async () => {
  const run = async (answer: ClaudeResult | null, withBank = true) => {
    const q = makeQuestion('q1');
    await createCvQueue(deps(makeStore([], withBank, [q]), makeWorker(answer ? [answer] : []))).kick();
    assert.ok(q.outcome && !q.outcome.ok);
    return q.outcome.code;
  };
  assert.equal(await run({ ok: false, code: 'usage_limit', message: 'limit' }), 'usage_limit');
  assert.equal(await run({ ok: true, output: { answer: ' ', notes: [] }, models: [] }), 'invalid_output');
  assert.equal(await run(null, false), 'no_bank');
});

const FACTS = { company: 'Contoso Ltd', location: 'Madrid', workMode: 'Remoto', salary: '', technologies: ['React'], highlights: ['Contrato indefinido.'] };

test('key facts are read after everything that is waiting, without notifying', async () => {
  const facts: FactsRow[] = [{ id: 'f1', postingText: POSTING, url: null }, { id: 'f2', postingText: POSTING, url: null }];
  const store = makeStore([makeRow('a')], true, [makeQuestion('q1')], facts);
  const worker = makeWorker([
    { ok: true, output: { answer: 'React.', notes: [] }, models: [] },
    { ok: true, output: answerFor(selectionEn), models: [] },
    { ok: true, output: FACTS, models: [] },
    { ok: true, output: FACTS, models: [] },
  ]);
  let notified = 0;
  await createCvQueue(deps(store, worker, { notify: async () => void notified++, notifyQuestion: async () => void notified++ })).kick();
  assert.deepEqual(store.statuses, ['q1:answering', 'a:selecting', 'a:rendering', 'f1:facts', 'f2:facts']);
  assert.deepEqual(facts.map((f) => f.outcome), [{ ok: true, facts: FACTS }, { ok: true, facts: FACTS }]);
  assert.equal(notified, 2);
});

test('failed key facts keep their code and do not stop the rest', async () => {
  const facts: FactsRow[] = ['f1', 'f2', 'f3'].map((id) => ({ id, postingText: POSTING, url: null }));
  const store = makeStore([], false, [], facts);
  const worker = makeWorker([
    { ok: false, code: 'usage_limit', message: 'limit' },
    { ok: true, output: { company: 'x' }, models: [] },
    { ok: true, output: FACTS, models: [] },
  ]);
  await createCvQueue(deps(store, worker)).kick();
  assert.deepEqual(facts.map((f) => (f.outcome!.ok ? 'ok' : f.outcome!.code)), ['usage_limit', 'invalid_output', 'ok']);
});

test('the question notification opens its posting', () => {
  const payload = cvQuestionNotification(makeQuestion('q1', { question: 'x'.repeat(300) }), { ok: true, answer: 'a', notes: [], bankVersion: 1 });
  assert.equal(payload.url, '/dashboard/cv/p1');
  assert.equal(payload.body.length, 118);
});
