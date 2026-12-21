import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listChange, planRotation } from './streaming-rotation.ts';
import type { MinerCampaign } from './twitch-miner';

interface Options {
  linked?: boolean;
  benefit?: string;
  claimed?: boolean;
  active?: boolean;
}

function campaign(game: string, endsDay: number, options: Options = {}): MinerCampaign {
  const { linked = true, benefit = 'DIRECT_ENTITLEMENT', claimed = false, active = true } = options;
  const endsAt = `2027-01-${String(endsDay).padStart(2, '0')}T12:00:00Z`;
  return {
    id: `${game}-${endsDay}`,
    name: `${game} ${endsDay}`,
    game_name: game,
    game_box_art_url: null,
    link_url: null,
    linked,
    active,
    upcoming: !active,
    expired: false,
    ends_at: endsAt,
    drops: [
      {
        id: 'd',
        name: 'drop',
        current_minutes: 0,
        required_minutes: 60,
        progress: 0,
        is_claimed: claimed,
        can_claim: false,
        benefits: [{ name: 'b', type: benefit, image_url: '' }],
        ends_at: endsAt,
      },
    ],
  };
}

const none = { included: [], forced: null };

test('orders games by the earliest end date of their pending campaigns', () => {
  const plan = planRotation(
    [campaign('Late', 20), campaign('Soon', 5), campaign('Late', 3, { claimed: true })],
    none,
  );
  assert.deepEqual(plan?.games, ['Soon', 'Late']);
});

test('game finished: it leaves the list and the next one moves up', () => {
  const plan = planRotation([campaign('Soon', 5, { claimed: true }), campaign('Late', 20)], none);
  assert.deepEqual(plan?.games, ['Late']);
});

test('sooner campaign appears: it moves to the front', () => {
  const before = planRotation([campaign('A', 20)], none);
  const after = planRotation([campaign('A', 20), campaign('B', 10)], none);
  assert.deepEqual(before?.games, ['A']);
  assert.deepEqual(after?.games, ['B', 'A']);
});

test('unmarked badge game is not mined, a marked one is', () => {
  const campaigns = [campaign('Linked', 20), campaign('Badge', 5, { linked: false, benefit: 'BADGE' })];
  assert.deepEqual(planRotation(campaigns, none)?.games, ['Linked']);
  assert.deepEqual(planRotation(campaigns, { included: ['badge'], forced: null })?.games, [
    'Badge',
    'Linked',
  ]);
});

test('a marked game that needs linking is not mined', () => {
  const plan = planRotation([campaign('Locked', 5, { linked: false })], {
    included: ['Locked'],
    forced: null,
  });
  assert.deepEqual(plan?.games, []);
});

test('forced game goes first whatever the end dates', () => {
  const plan = planRotation([campaign('Soon', 5), campaign('Late', 20)], {
    included: [],
    forced: 'late',
  });
  assert.deepEqual(plan, { games: ['Late', 'Soon'], forced: 'Late' });
});

test('forcing a badge game includes it', () => {
  const plan = planRotation(
    [campaign('Linked', 5), campaign('Badge', 20, { linked: false, benefit: 'EMOTE' })],
    { included: [], forced: 'Badge' },
  );
  assert.deepEqual(plan?.games, ['Badge', 'Linked']);
});

test('forced game finished: the force is released', () => {
  const plan = planRotation([campaign('Soon', 5), campaign('Late', 20, { claimed: true })], {
    included: [],
    forced: 'Late',
  });
  assert.deepEqual(plan, { games: ['Soon'], forced: null });
});

test('empty inventory changes nothing', () => {
  assert.equal(planRotation([], { included: ['A'], forced: 'A' }), null);
});

test('upcoming campaigns are ignored', () => {
  assert.deepEqual(planRotation([campaign('Next', 5, { active: false })], none)?.games, []);
});

test('writes only when the list changes', () => {
  assert.equal(listChange(['A', 'B'], ['a', 'b']), null);
  assert.equal(listChange([], []), null);
  assert.deepEqual(listChange(['A', 'B'], ['A']), { games: ['A'], exitManual: false });
});

test('leaves manual mode only when the first game changes', () => {
  assert.deepEqual(listChange(['A', 'B'], ['B', 'A']), { games: ['B', 'A'], exitManual: true });
  assert.deepEqual(listChange(['A'], []), { games: [], exitManual: true });
  assert.deepEqual(listChange([], ['A']), { games: ['A'], exitManual: false });
});
