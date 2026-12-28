import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { validateBank, type CvBank } from './bank.ts';
import { ensureGenericCv, type GenericDeps, type StoredGeneric } from './generic.ts';
import { cvFileName } from './naming.ts';
import { pruneSelection, validateSelection, type CvSelection } from './selection.ts';
import { createWorkerLock, type CompileResult } from './worker.ts';

const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
function fixtureBank(): CvBank {
  const result = validateBank(load('bank.json'));
  if (!result.ok) throw new Error('fixture bank invalid');
  return result.bank;
}
const YEAR = 2026;

function setup(over: Partial<StoredGeneric> = {}, version = 2) {
  const bank = fixtureBank();
  const pdfName = cvFileName(bank.meta.name, 'en', YEAR);
  const state = {
    cv: { id: 'cv', status: 'ready', selection: load('selection-en.json') as CvSelection, bankVersion: 2, pdf: { id: 'old', fileName: pdfName }, ...over } as StoredGeneric | null,
    bodies: [] as string[],
    result: { ok: true, tex: 'tex', pdf: Buffer.from('%PDF') } as CompileResult,
  };
  const lock = createWorkerLock();
  const deps: GenericDeps = {
    load: async () => (state.cv ? { ...state.cv } : null),
    bank: async () => ({ version, bank }),
    save: async (id, selection, bankVersion, files) => {
      state.cv = { id, status: 'ready', selection, bankVersion, pdf: { id: 'new', fileName: files[0]!.fileName } };
    },
    worker: {
      compile: async ({ body }) => {
        state.bodies.push(body);
        return state.result;
      },
    },
    lock,
    year: YEAR,
  };
  return { bank, state, deps, lock };
}

test('a PDF from the current bank is served without compiling', async () => {
  const { state, deps } = setup();
  assert.deepEqual(await ensureGenericCv('en', deps), { ok: true, fileId: 'old' });
  assert.equal(state.bodies.length, 0);
});

test('another or unknown bank version, no PDF or last year’s name compile once', async () => {
  for (const over of [{ bankVersion: 1 }, { bankVersion: null }, { pdf: null }, { pdf: { id: 'old', fileName: 'X_CV_2025_EN.pdf' } }]) {
    const { state, deps } = setup(over);
    assert.deepEqual(await ensureGenericCv('en', deps), { ok: true, fileId: 'new' });
    assert.deepEqual(await ensureGenericCv('en', deps), { ok: true, fileId: 'new' });
    assert.equal(state.bodies.length, 1);
    assert.equal(state.cv?.bankVersion, 2);
  }
});

test('items no longer in the bank are left out', async () => {
  const { state, deps, bank } = setup({ bankVersion: 1 });
  const sel = state.cv!.selection as Record<string, never> & CvSelection;
  (sel.experience!.northwind as Record<string, string[]>).harbor!.push('gone-1');
  (sel.experience!.northwind as Record<string, string[]>)['gone-project'] = ['x'];
  sel.experience!.initech = { core: ['x'] };
  sel.headline = 'goneVariant';
  sel.skills = [...(sel.skills ?? []), { id: 'gone-group' }];
  sel.personalProject = [...(sel.personalProject ?? []), 'gone-2'];
  assert.equal((await ensureGenericCv('en', deps)).ok, true);
  assert.deepEqual(validateSelection(bank, state.cv!.selection), []);
  assert.equal(state.cv!.selection.headline, undefined);
  assert.doesNotMatch(state.bodies[0]!, /gone/);
});

test('pruning leaves a valid selection as it is', () => {
  for (const name of ['selection-en.json', 'selection-es.json']) {
    assert.deepEqual(pruneSelection(fixtureBank(), load(name)), load(name));
  }
  const adapted = { headline: 'Engineer for web products', summary: 'An adapted text.' };
  assert.deepEqual(pruneSelection(fixtureBank(), adapted), adapted);
});

test('a selection left without content is not compiled', async () => {
  const { state, deps } = setup({ bankVersion: 1, selection: { experience: { gone: { a: ['b'] } } } });
  const result = await ensureGenericCv('en', deps);
  assert.ok(!result.ok && result.error === 'empty_selection');
  assert.equal(state.bodies.length, 0);
});

test('a busy compiler answers at once and never gives the old PDF', async () => {
  const { state, deps, lock } = setup({ bankVersion: 1 });
  let release = () => {};
  const other = lock.run(() => new Promise<void>((resolve) => (release = resolve)));
  assert.deepEqual(await ensureGenericCv('en', deps), { ok: false, status: 409, error: 'busy' });
  release();
  await other;
  assert.equal(state.cv?.bankVersion, 1);
});

test('failures are reported and keep what was stored', async () => {
  for (const [code, status] of [['compile_error', 422], ['unreachable', 502], ['busy', 409]] as const) {
    const { state, deps } = setup({ bankVersion: 1 });
    state.result = { ok: false, code, message: 'x' };
    const result = await ensureGenericCv('en', deps);
    assert.ok(!result.ok && result.error === code && result.status === status);
    assert.equal(state.cv?.pdf?.id, 'old');
  }
});

test('no stored CV and no bank are readable errors', async () => {
  const { state, deps } = setup();
  assert.deepEqual(await ensureGenericCv('en', { ...deps, bank: async () => null }), { ok: false, status: 409, error: 'no_bank' });
  state.cv = null;
  assert.deepEqual(await ensureGenericCv('en', deps), { ok: false, status: 404, error: 'not_found' });
});
