import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { bankHash, canonicalJson, modelView, parseBank, validateBank } from './bank.ts';

const raw = readFileSync(new URL('./fixtures/bank.json', import.meta.url), 'utf8');
const fixture = () => JSON.parse(raw);

test('the synthetic bank is valid and warns about the missing Spanish bullet', () => {
  const result = parseBank(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.warnings, [{ kind: 'missingEs', id: 'harbor-3' }]);
  assert.match(result.hash, /^[0-9a-f]{64}$/);
});

test('a duplicated bullet id is rejected naming the id', () => {
  const bank = fixture();
  bank.experience[1].projects[0].bullets[0].id = 'harbor-1';
  const result = validateBank(bank);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.errors, ['Duplicated bullet id "harbor-1"']);
});

test('a personal project bullet cannot reuse an experience id', () => {
  const bank = fixture();
  bank.personalProject.bullets[0].id = 'lumen-1';
  const result = validateBank(bank);
  assert.equal(result.ok, false);
});

test('missing required fields are reported with their path', () => {
  const bank = fixture();
  delete bank.meta.name;
  bank.skillGroups[0].items = 'TypeScript';
  const result = validateBank(bank);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((e) => e.startsWith('meta.name')));
  assert.ok(result.errors.some((e) => e.startsWith('skillGroups.0.items')));
});

test('invalid JSON is rejected with a readable message', () => {
  const result = parseBank('{ "meta": ');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors[0] ?? '', /^Invalid JSON/);
});

test('unknown keys are kept', () => {
  const result = validateBank(fixture());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const bank = result.bank as Record<string, unknown>;
  assert.ok(Array.isArray(bank._editorialNotes));
  assert.ok('candidates' in result.bank.experience[0]!.projects[0]!);
  assert.deepEqual(result.bank.experience[0]!.projects[0]!.bullets[0]!.tags, ['node', 'workers', 'backend']);
});

test('the hash ignores formatting and key order but not content', () => {
  const a = fixture();
  const reformatted = JSON.parse(JSON.stringify(a));
  const reordered = { ...reformatted, meta: { ...reformatted.meta } };
  const { name, ...rest } = reordered.meta;
  reordered.meta = { ...rest, name };
  assert.equal(bankHash(a), bankHash(JSON.parse(JSON.stringify(a, null, 4))));
  assert.equal(bankHash(a), bankHash(reordered));
  reordered.meta.name = 'Someone Else';
  assert.notEqual(bankHash(a), bankHash(reordered));
});

test('canonical JSON sorts keys and keeps array order', () => {
  assert.equal(canonicalJson({ b: 1, a: [3, 1, { d: 1, c: 2 }] }), '{"a":[3,1,{"c":2,"d":1}],"b":1}');
});

test('the model view drops candidates and contact details', () => {
  const result = validateBank(fixture());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const view = JSON.stringify(modelView(result.bank));
  assert.ok(!view.includes('CANDIDATE-SECRET-TEXT'));
  assert.ok(!view.includes('candidates'));
  assert.ok(!view.includes('600 000 000'));
  assert.ok(!view.includes('example.com'));
  assert.ok(!view.includes('linkedin'));
  assert.ok(view.includes('Álex Muñoz Prieto'));
  assert.ok(view.includes('harbor-1'));
  // El original no se toca.
  assert.ok('candidates' in result.bank.experience[0]!.projects[0]!);
});
