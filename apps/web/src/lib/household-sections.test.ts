import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUSEHOLD_SECTIONS,
  allowedSections,
  canOpen,
  deniedFromAllowed,
  isHouseholdSection,
  receivesHouseholdPush,
} from './household-sections.ts';
import { viewerSectionsInput } from './household-sections-input.ts';

test('owners, admins and the super admin get every section, whatever is stored', () => {
  for (const role of ['owner', 'admin'] as const) {
    assert.deepEqual(allowedSections(role, ['cameras', 'family'], false), [...HOUSEHOLD_SECTIONS]);
  }
  assert.deepEqual(allowedSections('viewer', ['cameras'], true), [...HOUSEHOLD_SECTIONS]);
  assert.deepEqual(allowedSections(null, [], true), [...HOUSEHOLD_SECTIONS]);
  assert.equal(HOUSEHOLD_SECTIONS.length, 9);
});

test('a viewer with an empty deny-list gets all nine sections', () => {
  assert.deepEqual(allowedSections('viewer', [], false), [...HOUSEHOLD_SECTIONS]);
  assert.deepEqual(allowedSections('viewer', null, false), [...HOUSEHOLD_SECTIONS]);
});

test('a viewer loses exactly the denied sections', () => {
  const allowed = allowedSections('viewer', ['cameras'], false);
  assert.equal(allowed.length, 8);
  assert.ok(!allowed.includes('cameras'));
  assert.equal(canOpen('viewer', ['cameras'], false, 'cameras'), false);
  assert.equal(canOpen('viewer', ['cameras'], false, 'family'), true);
});

test('unknown stored keys are ignored', () => {
  assert.deepEqual(allowedSections('viewer', ['garage', 'lights'], false).includes('lights'), false);
  assert.equal(allowedSections('viewer', ['garage'], false).length, 9);
});

test('no membership and no super admin means nothing', () => {
  assert.deepEqual(allowedSections(null, [], false), []);
});

test('the stored deny-list is the complement of what is ticked', () => {
  assert.deepEqual(deniedFromAllowed([...HOUSEHOLD_SECTIONS]), []);
  assert.deepEqual(deniedFromAllowed([]), [...HOUSEHOLD_SECTIONS]);
  assert.deepEqual(
    deniedFromAllowed(HOUSEHOLD_SECTIONS.filter((s) => s !== 'cameras' && s !== 'printer')),
    ['cameras', 'printer'],
  );
});

test('the sheet input accepts only known, unique keys', () => {
  const base = { householdId: 'h1', userId: 'u1' };
  assert.equal(viewerSectionsInput.safeParse({ ...base, allowed: ['family', 'shopping'] }).success, true);
  assert.equal(viewerSectionsInput.safeParse({ ...base, allowed: [] }).success, true);
  assert.equal(viewerSectionsInput.safeParse({ ...base, allowed: ['finance'] }).success, false);
  assert.equal(viewerSectionsInput.safeParse({ ...base, allowed: ['family', 'family'] }).success, false);
  assert.equal(viewerSectionsInput.safeParse({ ...base, allowed: 'family' }).success, false);
});

test('section key guard', () => {
  assert.equal(isHouseholdSection('family'), true);
  assert.equal(isHouseholdSection('finance'), false);
  assert.equal(isHouseholdSection(3), false);
});

test('push recipients: a viewer with Cameras denied gets no camera push, others do', () => {
  const viewer = { role: 'viewer' as const, denied: ['cameras'], superAdmin: false };
  const owner = { role: 'owner' as const, denied: ['cameras'], superAdmin: false };
  assert.equal(receivesHouseholdPush(viewer, 'cameras'), false);
  assert.equal(receivesHouseholdPush(viewer, 'lights'), true);
  assert.equal(receivesHouseholdPush(owner, 'cameras'), true);
  assert.equal(receivesHouseholdPush({ ...viewer, superAdmin: true }, 'cameras'), true);
  assert.equal(receivesHouseholdPush(viewer, undefined), true);
  assert.equal(receivesHouseholdPush({ ...viewer, denied: ['family'] }, 'family'), false);
});
