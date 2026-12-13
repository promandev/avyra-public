import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgendaEntry } from '../family-types.ts';
import { parseKioskAction } from './action-input.ts';
import { settle } from './panel.ts';
import { renderKiosk, type RenderContext } from './render.ts';
import { parseSection, parseWeek, sectionForAction } from './sections.ts';
import type { KioskData, MemberView } from './view.ts';

const ctx: RenderContext = {
  t: (k, v) => (v ? `${k}:${Object.values(v).join(',')}` : k),
  locale: 'es-ES',
  token: 'TOKEN123',
};

const entry = (over: Partial<AgendaEntry>): AgendaEntry => ({
  key: 'k', source: 'event', sourceId: 's', title: 'Pediatra', category: 'medical', allDay: false,
  day: '2026-12-16', startDay: '2026-12-16', endDay: '2026-12-16', start: new Date('2026-12-16T09:00:00Z'),
  end: null, memberIds: ['leo'], color: '#0091FF', readOnly: false, location: null, recurring: false, ...over,
});

const leo: MemberView = { id: 'leo', name: '<Leo>', color: '#0091FF', emoji: '🦁', kind: 'child' };
const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];

const data: KioskData = {
  now: new Date('2026-12-16T08:05:00Z'),
  today: '2026-12-16',
  section: 'calendar',
  saver: true,
  members: [leo],
  weather: {
    ok: true,
    value: {
      icon: 'rain', isDay: true, temperature: 7, feelsLike: 5, max: 11, min: 3,
      sunrise: '08:31', sunset: '17:51', hours: [], days: [],
    },
  },
  home: { ok: true, value: { average: 21.4, rooms: [{ name: 'Salón', temperature: 21.4 }] } },
  calendar: {
    ok: true,
    value: {
      week: 0,
      days: week.map((day) => ({ day, entries: day === '2026-12-16' ? [entry({})] : [] })),
      nextMatches: [entry({ source: 'match', title: 'A - B', day: '2026-12-24' })],
    },
  },
  challenges: {
    ok: true,
    value: [
      {
        member: leo,
        greens: 3,
        reward: { goal: 3, prize: 'Peli' },
        challenges: [
          {
            id: 'c1', title: '<b>Cama</b>', emoji: '🛏️',
            cells: week.map((day) => ({ day, due: true, face: day === '2026-12-16' ? ('green' as const) : null })),
          },
          { id: 'c2', title: 'Mochila', emoji: null, cells: week.map((day) => ({ day, due: false, face: null })) },
        ],
      },
    ],
  },
  tasks: {
    ok: true,
    value: [{ memberId: 'leo', items: [{ task: { id: 't1', title: '<b>Dientes</b>', emoji: '🦷', memberId: 'leo', schedule: 'daily', weekdays: [], dueDate: null }, done: false, overdue: false }] }],
  },
  notes: { ok: true, value: [{ id: 'n1', body: '"><script>x</script>', color: 'green', pinned: true, authorName: 'iPad' }] },
  shopping: { ok: false },
  screen: null,
};

const render = (over: Partial<KioskData> = {}) => {
  const markup = renderKiosk(ctx, { ...data, ...over });
  return { saver: markup.saver.value, root: markup.root.value };
};

/** El trozo de una sección. */
const view = (root: string, name: string) => root.split(`data-view="${name}"`)[1]!.split('<section class="view')[0]!;

test('el salvapantallas lleva hora de Madrid, fecha y las dos temperaturas', () => {
  const { saver } = render();
  assert.match(saver, /data-clock>09:05</);
  assert.match(saver, /Miércoles, 16 de diciembre/);
  assert.match(saver, /temp-out[^]*7°[^]*outside/);
  assert.match(saver, /temp-home[^]*21,4°[^]*atHome/);
  assert.match(saver, /href="\/kiosk\/TOKEN123\?s=calendar"/);
  assert.match(saver, /wx-rain/);
});

test('una temperatura sin lectura no se pinta', () => {
  assert.ok(!render({ home: { ok: false } }).saver.includes('temp-home'));
  assert.ok(!render({ home: { ok: true, value: null } }).saver.includes('temp-home'));
  assert.ok(!render({ weather: { ok: false } }).saver.includes('temp-out'));
});

test('el calendario va de lunes a domingo con hoy destacado y es la sección por defecto', () => {
  const { root } = render();
  assert.match(root, /class="view view-calendar on"/);
  const calendar = view(root, 'calendar');
  const pages = [...calendar.matchAll(/<article class="page([^"]*)" data-day="[^"]+">\s*<h2><span class="page-weekday">([^<]+)</g)];
  assert.deepEqual(pages.map((p) => p[2]), ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']);
  assert.deepEqual(pages.map((p) => p[1]!.trim()), ['is-past', 'is-past', 'is-today', '', '', '', 'is-sunday']);
  assert.match(calendar, /10:00/);
  assert.match(calendar, /next-match[^]*A - B/);
});

test('las semanas tienen límite', () => {
  const shown = data.calendar.ok ? data.calendar.value : null;
  const at = (w: number) => view(render({ calendar: { ok: true, value: { ...shown!, week: w } } }).root, 'calendar');
  assert.match(at(-1), /is-off/);
  assert.ok(!at(-1).includes('data-week="-2"'));
  assert.ok(!at(8).includes('data-week="9"'));
  assert.match(at(3), /data-week="2"[^]*data-week="0"[^]*data-week="4"/);
});

test('nombres, retos, tareas y notas salen escapados', () => {
  const { root } = render();
  assert.ok(!root.includes('<script>x'));
  assert.ok(!root.includes('<b>Dientes'));
  assert.ok(!root.includes('<b>Cama'));
  assert.ok(root.includes('&lt;Leo&gt;'));
});

test('retos: tocar la carita puesta la quita y un día que no toca no tiene botones', () => {
  const html = view(render().root, 'challenges');
  assert.equal((html.match(/data-kiosk="challenge.mark"/g) ?? []).length, 3);
  assert.match(html, /name="level" value="none">\s*<button type="submit" class="face-btn face-btn-green on"/);
  assert.match(html, /name="level" value="orange"/);
  assert.match(html, /name="day" value="2026-12-16"/);
  assert.match(html, /notToday/);
  assert.match(html, /reward is-won[^]*rewardWon[^]*Peli/);
});

test('sin niños o sin datos la sección lo dice', () => {
  assert.match(view(render({ challenges: { ok: true, value: [] } }).root, 'challenges'), /noChildren/);
  assert.match(view(render({ challenges: { ok: false } }).root, 'challenges'), /unavailable/);
});

test('un panel caído dice «No disponible» y los demás se pintan', () => {
  const { root } = render();
  assert.match(view(root, 'shopping'), /unavailable/);
  assert.match(view(root, 'tasks'), /Dientes/);
  assert.match(view(root, 'tasks'), /action="\/kiosk\/TOKEN123\/actions"[^]*name="done" value="1"/);
});

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

test('«Me voy» está en el menú como formulario y es una acción sin datos', () => {
  const { root } = render();
  assert.match(root, /<form class="rail-away"[^>]*data-kiosk="screen\.away" hidden>/);
  assert.deepEqual(parseKioskAction(form({ action: 'screen.away', id: 'otra-pantalla' })), { action: 'screen.away' });
  assert.equal(sectionForAction('screen.away'), 'calendar');
});

test('lista blanca de acciones', () => {
  assert.deepEqual(parseKioskAction(form({ action: 'task.toggle', id: 'a', done: '1' })), { action: 'task.toggle', id: 'a', done: true });
  assert.deepEqual(parseKioskAction(form({ action: 'note.add', body: ' hola ' })), { action: 'note.add', body: 'hola', color: 'yellow' });
  assert.equal(parseKioskAction(form({ action: 'shopping.add', list: 'todo.x', item: 'leche' }))?.action, 'shopping.add');
  assert.deepEqual(
    parseKioskAction(form({ action: 'challenge.mark', id: 'c1', day: '2026-12-16', level: 'red' })),
    { action: 'challenge.mark', id: 'c1', day: '2026-12-16', level: 'red' },
  );
  assert.deepEqual(
    parseKioskAction(form({ action: 'challenge.mark', id: 'c1', day: '2026-12-16', level: 'none' })),
    { action: 'challenge.mark', id: 'c1', day: '2026-12-16', level: null },
  );
  assert.deepEqual(parseKioskAction(form({ action: 'calendar.refresh', w: '99' })), { action: 'calendar.refresh', week: 8 });
  for (const bad of [
    { action: 'event.create', title: 'x' },
    { action: 'task.update', id: 'a' },
    { action: 'task.toggle', id: 'a', done: 'yes' },
    { action: 'shopping.add', item: 'sin lista' },
    { action: 'shopping.add', list: 'todo.x', item: 'x'.repeat(201) },
    { action: 'note.add', body: '   ' },
    { action: 'challenge.mark', id: 'c1', day: 'hoy', level: 'green' },
    { action: 'challenge.mark', id: 'c1', day: '2026-12-16', level: 'blue' },
    { action: 'challenge.create', title: 'x' },
    {},
  ] as Record<string, string>[]) {
    assert.equal(parseKioskAction(form(bad)), null, JSON.stringify(bad));
  }
});

test('sección y semana salen de una lista blanca', () => {
  assert.equal(parseSection('tasks'), 'tasks');
  assert.equal(parseSection('../x'), null);
  assert.deepEqual(['abc', '-9', '3', null].map(parseWeek), [0, -1, 3, 0]);
  assert.deepEqual(
    (['task.toggle', 'note.add', 'shopping.toggle', 'challenge.mark', 'calendar.refresh'] as const).map(sectionForAction),
    ['tasks', 'notes', 'shopping', 'challenges', 'calendar'],
  );
});

test('settle: resultado, fallo y timeout', async () => {
  const silence = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await settle(async () => 1, 50, 'a'), { ok: true, value: 1 });
    assert.deepEqual(await settle(async () => { throw new Error('x'); }, 50, 'b'), { ok: false });
    assert.deepEqual(await settle(() => new Promise((r) => setTimeout(r, 200)), 10, 'c'), { ok: false });
  } finally {
    console.error = silence;
  }
});

test('añadir desde la pantalla: sin hora es de todo el día y la fecha suelta manda', () => {
  const allDay = parseKioskAction(form({ action: 'event.add', title: ' Cole ', day: '2026-12-10', category: 'school', w: '1' }));
  assert.equal(allDay?.action, 'event.add');
  if (allDay?.action === 'event.add') {
    assert.deepEqual([allDay.event.title, allDay.event.allDay, allDay.event.startDate, allDay.week], ['Cole', true, '2026-12-10', 1]);
    assert.equal(allDay.event.remindMinutes, null);
  }
  const timed = parseKioskAction(form({ action: 'event.add', title: 'Dentista', day: '2026-12-10', date: '2027-01-07', time: '17:30' }));
  if (timed?.action !== 'event.add') assert.fail('esperaba un evento');
  assert.equal(timed.event.startsAt?.toISOString(), '2027-01-07T16:30:00.000Z');
  const bads: Record<string, string>[] = [{ title: '', day: '2026-12-10' }, { title: 'x' }, { title: 'x', day: '2026-12-10', category: 'boda' }];
  for (const bad of bads) {
    assert.equal(parseKioskAction(form({ action: 'event.add', ...bad })), null);
  }
});

test('añadir desde la pantalla: cuándo toca una tarea', () => {
  const task = (fields: Record<string, string>) => {
    const parsed = parseKioskAction(form({ action: 'task.add', title: 'Regar', ...fields }), '2026-12-31');
    if (parsed?.action !== 'task.add') assert.fail('esperaba una tarea');
    return [parsed.task.schedule, parsed.task.dueDate, parsed.task.weekdays];
  };
  assert.deepEqual(task({}), ['once', '2026-12-31', []]);
  assert.deepEqual(task({ when: 'tomorrow' }), ['once', '2027-01-01', []]);
  assert.deepEqual(task({ when: 'daily' }), ['daily', null, []]);
  const weekly = form({ action: 'task.add', title: 'Judo' });
  weekly.append('wd', '1');
  weekly.append('wd', '3');
  const parsed = parseKioskAction(weekly, '2026-12-31');
  assert.deepEqual(parsed?.action === 'task.add' ? [parsed.task.schedule, parsed.task.weekdays] : null, ['weekly', [1, 3]]);
  assert.equal(parseKioskAction(form({ action: 'task.add', title: 'x', when: 'nunca' })), null);
});

test('borrar, brillo y a qué sección se vuelve', () => {
  assert.deepEqual(parseKioskAction(form({ action: 'task.delete', id: 'a' })), { action: 'task.delete', id: 'a' });
  assert.equal(parseKioskAction(form({ action: 'event.delete', id: '' })), null);
  assert.equal(parseKioskAction(form({ action: 'screen.brightness', direction: 'max' })), null);
  assert.deepEqual(
    (['event.add', 'event.delete', 'task.add', 'task.delete', 'screen.brightness'] as const).map(sectionForAction),
    ['calendar', 'calendar', 'tasks', 'tasks', 'calendar'],
  );
});
