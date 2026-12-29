import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CameraDetectionType, PastDetection } from './camera-alert-policy.ts';
import {
  drainClips,
  expireClips,
  EXPIRE_MS,
  hourDir,
  parseClipRef,
  rescueClips,
  type ClassifyResult,
  type ClipQueueDeps,
  type PendingClip,
  type QuietClip,
} from './clip-queue.ts';

type Row = PendingClip & { open: boolean; type: CameraDetectionType; hasPet: boolean; quiet?: QuietClip | null };

/** Una casa de mentira: SD, base de datos y reconocedor en memoria. */
function house(start: string) {
  let now = Date.parse(start);
  let seq = 0;
  const rows: Row[] = [];
  const h = {
    rows,
    clips: [] as string[],
    seen: {} as Record<string, ClassifyResult>,
    cameraUp: true,
    workerUp: true,
    twilight: true,
    asked: [] as string[],
    listed: [] as string[],
    alerts: [] as string[],
    problems: [] as string[],
    wait: (ms: number) => { now += ms; },
    webhook(deviceId = 'cam') {
      rows.push({
        id: `r${++seq}`, deviceId, occurredAt: new Date(now), queuedAt: new Date(now),
        clipRef: null, open: true, type: 'motion', hasPet: false,
      });
    },
    detection(type: CameraDetectionType, iso: string) {
      const at = new Date(iso);
      rows.push({ id: `r${++seq}`, deviceId: 'cam', occurredAt: at, queuedAt: at, clipRef: null, open: false, type, hasPet: false });
    },
    types: () => rows.map((r) => (r.open ? 'pending' : r.type)),
  };
  const deps: ClipQueueDeps = {
    now: () => new Date(now),
    pending: async () =>
      rows.filter((r) => r.open)
        .sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime() || a.occurredAt.getTime() - b.occurredAt.getTime())
        .map((r) => ({ ...r })),
    listClips: async (_id, dirs) => {
      h.listed.push(...dirs);
      return h.cameraUp ? h.clips.filter((c) => dirs.includes(c.split('/')[0]!)).map((c) => parseClipRef(c)!) : null;
    },
    known: async (_id, refs) => new Set(refs.filter((ref) => rows.some((r) => r.clipRef === ref))),
    assign: async (id, clip) => {
      Object.assign(rows.find((r) => r.id === id)!, { clipRef: clip.ref, occurredAt: clip.start });
    },
    add: async (from, clip) => {
      rows.push({ ...from, id: `r${++seq}`, clipRef: clip.ref, occurredAt: clip.start, open: true, type: 'motion', hasPet: false });
    },
    discard: async (id) => { rows.splice(rows.findIndex((r) => r.id === id), 1); },
    rescue: async (deviceId, clip) => {
      rows.push({
        id: `r${++seq}`, deviceId, occurredAt: clip.start, queuedAt: new Date(now),
        clipRef: clip.ref, open: true, type: 'motion', hasPet: false,
      });
    },
    classify: async (_id, ref) => {
      if (!h.workerUp) return { ok: false, retry: true, error: 'worker down' };
      h.asked.push(ref);
      return h.seen[ref] ?? { ok: true, seen: { person: false, pet: false } };
    },
    twilight: async () => h.twilight,
    finish: async (id, type, seen, quiet) => {
      const row = rows.find((r) => r.id === id);
      if (!row?.open) return false;
      Object.assign(row, { open: false, type, hasPet: seen?.pet ?? false, quiet });
      return true;
    },
    history: async (deviceId, since, exceptId): Promise<PastDetection[]> =>
      rows.filter((r) => !r.open && r.deviceId === deviceId && r.id !== exceptId && r.occurredAt >= since)
        .map((r) => ({
          ...r,
          type: r.quiet ?? r.type,
          endedAt: (r.clipRef && parseClipRef(r.clipRef)?.end) || undefined,
        })),
    alert: async (_row, type, decision) => { if (decision.notify) h.alerts.push(`${type}:${decision.audience}`); },
    problem: (_id, message) => { h.problems.push(message); },
  };
  return { h, deps };
}

const CAT: ClassifyResult = { ok: true, seen: { person: false, pet: true } };
const PERSON: ClassifyResult = { ok: true, seen: { person: true, pet: false } };
const dir = '2026Y12M28D19H';

test('clip names and hour folders are read in UTC', () => {
  assert.equal(hourDir(new Date('2026-12-28T00:30:00+01:00')), '2026Y12M27D23H');
  const clip = parseClipRef(`${dir}/E130M05S42.mp4`)!;
  assert.equal(clip.start.toISOString(), '2026-12-28T19:30:05.000Z');
  assert.equal(clip.end.toISOString(), '2026-12-28T19:30:47.000Z');
  assert.equal(parseClipRef(`${dir}/../../etc/passwd`), null);
});

test('a cat eating is stored as a pet at the time of its clip', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.seen[h.clips[0]!] = CAT;
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.types(), ['animal']);
  assert.equal(h.rows[0]!.occurredAt.toISOString(), '2026-12-28T19:30:05.000Z');
  assert.deepEqual(h.alerts, ['animal:pets']);
});

test('daybreak is silent, the still clip after it too, and a later movement alerts', async () => {
  const { h, deps } = house('2026-12-28T07:51:14Z');
  const [dawn, still, moved] = ['50M21S39', '51M00S60', '52M00S60'].map((n) => `2026Y12M28D07H/E1${n}.mp4`) as [string, string, string];
  h.seen[dawn] = { ok: true, seen: { person: false, pet: false, light: true } };
  h.seen[still] = { ok: true, seen: { person: false, pet: false, still: true } };
  for (const clip of [dawn, still]) {
    h.clips.push(clip);
    h.webhook();
    await drainClips(deps);
    h.wait(60_000);
  }
  assert.deepEqual(h.alerts, []);
  h.clips.push(moved);
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.alerts, ['motion:all']);
});

test('a clip where nothing moves is silent and a later movement alerts', async () => {
  const { h, deps } = house('2026-12-28T02:32:02Z');
  const [still, moved] = ['31M25S35', '32M00S60'].map((n) => `2026Y12M28D02H/E1${n}.mp4`) as [string, string];
  h.seen[still] = { ok: true, seen: { person: false, pet: false, still: true, steady: true } };
  h.clips = [still];
  h.webhook();
  await drainClips(deps);
  assert.deepEqual([h.alerts, h.rows[0]!.quiet], [[], 'still']);
  h.wait(60_000);
  h.clips.push(moved);
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.alerts, ['motion:all']);
});

test('nothing moves but the whole room gets brighter: it alerts', async () => {
  const { h, deps } = house('2026-12-28T19:26:10Z');
  h.clips = [`${dir}/E125M00S60.mp4`];
  h.seen[h.clips[0]!] = { ok: true, seen: { person: false, pet: false, still: true, steady: false } };
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.alerts, ['motion:all']);
});

test('a lamp turned on at night alerts', async () => {
  const { h, deps } = house('2026-12-28T19:26:10Z');
  h.twilight = false;
  h.clips = [`${dir}/E125M00S60.mp4`];
  h.seen[h.clips[0]!] = { ok: true, seen: { person: false, pet: false, light: true } };
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.alerts, ['motion:all']);
});

test('one webhook for several clips stores one detection per clip, oldest first', async () => {
  const { h, deps } = house('2026-12-28T19:33:02Z');
  h.clips = [`${dir}/E132M10S20.mp4`, `${dir}/E131M00S60.mp4`, `${dir}/E110M00S60.mp4`];
  h.seen[h.clips[0]!] = PERSON;
  h.seen[h.clips[1]!] = CAT;
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.types(), ['animal', 'human']);
  assert.deepEqual(h.asked, [h.clips[1], h.clips[0]]);
  assert.deepEqual(h.alerts, ['animal:pets', 'human:all']);
});

test('a repeated webhook adds nothing', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.webhook();
  await drainClips(deps);
  h.wait(60_000);
  h.webhook();
  await drainClips(deps);
  assert.equal(h.rows.length, 1);
  assert.deepEqual(h.alerts, ['motion:all']);
});

test('a clip that began in the previous hour, and on the previous day, is found', async () => {
  const { h, deps } = house('2026-12-29T00:01:02Z');
  h.clips = ['2026Y12M28D23H/E159M10S60.mp4'];
  h.seen[h.clips[0]!] = CAT;
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.types(), ['animal']);
});

test('no clip yet: it waits, then ends as motion after three minutes', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.webhook();
  await drainClips(deps);
  await expireClips(deps);
  assert.deepEqual(h.types(), ['pending']);
  h.wait(EXPIRE_MS);
  await expireClips(deps);
  assert.deepEqual([h.types(), h.alerts], [['motion'], ['motion:all']]);
});

test('recognition service stopped: one motion alert, and no second one for the next clip', async () => {
  const { h, deps } = house('2026-12-28T19:33:02Z');
  h.workerUp = false;
  h.clips = [`${dir}/E131M00S60.mp4`, `${dir}/E132M10S20.mp4`];
  h.webhook();
  await drainClips(deps);
  assert.deepEqual(h.types(), ['pending', 'pending']);
  h.wait(EXPIRE_MS);
  await expireClips(deps);
  assert.deepEqual([h.types(), h.alerts], [['motion', 'motion'], ['motion:all']]);
});

test('work left by a restart is examined by the next pass', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.seen[h.clips[0]!] = PERSON;
  h.webhook();
  h.workerUp = false;
  await drainClips(deps);
  h.workerUp = true;
  h.wait(20_000);
  await drainClips(deps);
  assert.deepEqual([h.types(), h.alerts], [['human'], ['human:all']]);
});

test('a clip that expires while it is being examined alerts only once', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.webhook();
  const slow = { ...deps, classify: async () => { h.wait(EXPIRE_MS); await expireClips(deps); return PERSON; } };
  await drainClips(slow);
  assert.deepEqual([h.types(), h.alerts], [['motion'], ['motion:all']]);
});

test('an unreadable clip ends as motion at once', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.seen[h.clips[0]!] = { ok: false, retry: false, error: 'HTTP 422' };
  h.webhook();
  await drainClips(deps);
  assert.deepEqual([h.types(), h.alerts, h.problems], [['motion'], ['motion:all'], ['HTTP 422']]);
});

test('a camera that does not answer does not hold the others', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.webhook('dead');
  h.webhook('cam');
  const list = deps.listClips;
  await drainClips({ ...deps, listClips: async (id, dirs) => (id === 'dead' ? null : list(id, dirs)) });
  assert.deepEqual(h.types(), ['pending', 'motion']);
});

test('a long queue skips the clips of a person already alerted', async () => {
  const { h, deps } = house('2026-12-28T19:45:02Z');
  h.detection('human', '2026-12-28T19:39:30Z');
  h.clips = Array.from({ length: 12 }, (_, i) => `${dir}/E1${40 + Math.floor(i / 3)}M${['00', '20', '40'][i % 3]}S15.mp4`);
  h.webhook();
  await drainClips(deps);
  // El primero se examina antes de saber cuántos hay; de los once restantes sobra uno.
  assert.equal(h.asked.length, 11);
  assert.equal(h.types().includes('pending'), false);
  assert.deepEqual(h.alerts, []);
});

test('a sound during the clip belongs to its episode', async () => {
  const { h, deps } = house('2026-12-28T19:32:02Z');
  h.detection('sound', '2026-12-28T19:30:30Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.webhook();
  await drainClips(deps);
  assert.deepEqual([h.types(), h.alerts], [['sound', 'motion'], []]);
});

test('a clip the camera never reported is found, examined and alerts', async () => {
  const { h, deps } = house('2026-12-28T19:40:00Z');
  h.clips = [`${dir}/E130M05S42.mp4`];
  h.seen[h.clips[0]!] = PERSON;
  assert.equal(await rescueClips(['cam'], deps), 1);
  await drainClips(deps);
  assert.deepEqual([h.types(), h.alerts], [['human'], ['human:all']]);
  assert.equal(await rescueClips(['cam'], deps), 0);
});

test('a clip that has just ended is left to the camera, and the previous hour is checked too', async () => {
  const { h, deps } = house('2026-12-28T20:01:00Z');
  h.clips = ['2026Y12M28D20H/E100M05S42.mp4', `${dir}/E158M05S42.mp4`, '2026Y12M28D18H/E158M05S42.mp4'];
  assert.equal(await rescueClips(['cam'], deps), 1);
  assert.deepEqual(h.rows.map((r) => r.clipRef), [`${dir}/E158M05S42.mp4`]);
});

test('many lost clips come in turns, and a camera that is off is not a failure', async () => {
  const { h, deps } = house('2026-12-28T19:59:00Z');
  h.clips = Array.from({ length: 12 }, (_, i) => `${dir}/E1${10 + i}M00S60.mp4`);
  assert.equal(await rescueClips(['cam'], deps), 8);
  assert.equal(await rescueClips(['cam'], deps), 4);
  h.problems.length = 0;
  h.cameraUp = false;
  assert.equal(await rescueClips(['cam'], deps), 0);
  assert.deepEqual(h.problems, []);
});

test('the pause of an episode goes from the end of a clip to the start of the next', async () => {
  const { h, deps } = house('2026-12-28T14:33:01Z');
  const [cat, blurred, late] = ['32M01S59', '35M20S40', '39M10S50'].map((n) => `2026Y12M28D14H/E1${n}.mp4`) as [string, string, string];
  h.seen[cat] = CAT;
  for (const [clip, wait] of [[cat, 4 * 60_000], [blurred, 5 * 60_000], [late, 0]] as const) {
    h.clips.push(clip);
    h.webhook();
    await drainClips(deps);
    h.wait(wait);
  }
  // El borroso empieza 2 min 20 s después de acabar el gato; el último, 3 min 10 s después.
  assert.deepEqual(h.alerts, ['animal:pets', 'motion:all']);
});
