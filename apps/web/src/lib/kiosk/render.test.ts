import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHoy, renderWeek, type HoyData, type RenderContext } from './render.ts';
import { parseKioskAction } from './action-input.ts';
import { settle } from './panel.ts';
import type { AgendaEntry } from '../family-types.ts';

const ctx: RenderContext = {
  t: (k, v) => (v ? `${k}:${Object.values(v).join(',')}` : k),
  locale: 'es-ES',
  token: 'TOKEN123',
};

const entry = (over: Partial<AgendaEntry>): AgendaEntry => ({
  key: 'k', source: 'event', sourceId: 's', title: 'Pediatra', category: 'medical', allDay: false,
  day: '2026-12-14', startDay: '2026-12-14', endDay: '2026-12-14', start: new Date('2026-12-14T09:00:00Z'),
  end: null, memberIds: ['leo'], color: '#0091FF', readOnly: false, location: null, recurring: false, ...over,
});

const data: HoyData = {
  now: new Date('2026-12-14T07:00:00Z'),
  today: '2026-12-14',
  tomorrow: '2026-12-15',
  members: [{ id: 'leo', name: '<Leo>', color: '#0091FF', emoji: '🦁' }],
  weather: { ok: true, value: { emoji: '☀️', temperature: 9, max: 12, min: 3 } },
  agenda: { ok: true, value: [entry({}), entry({ source: 'birthday', title: 'Leo', age: 3, day: '2026-12-15', allDay: true, start: null })] },
  tasks: { ok: true, value: [{ memberId: 'leo', items: [{ task: { id: 't1', title: '<b>Dientes</b>', emoji: '🦷', memberId: 'leo', schedule: 'daily', weekdays: [], dueDate: null }, done: false, overdue: false }] }] },
  notes: { ok: true, value: [{ id: 'n1', body: '"><script>x</script>', color: 'green', pinned: true, authorName: 'iPad' }] },
  shopping: { ok: false },
  matches: { ok: true, value: [] },
};

test('Hoy pinta hora de Madrid, agenda, cumpleaños y tareas', () => {
  const out = renderHoy(ctx, data).value;
  assert.match(out, /data-clock>08:00</);
  assert.match(out, /10:00/);
  assert.match(out, /birthdayOf:Leo,3/);
  assert.match(out, /9°/);
});

test('Hoy escapa nombres, tareas y notas', () => {
  const out = renderHoy(ctx, data).value;
  assert.ok(!out.includes('<script>x'));
  assert.ok(!out.includes('<b>Dientes'));
  assert.ok(out.includes('&lt;Leo&gt;'));
});

test('un panel caído dice «No disponible» y los demás se pintan', () => {
  const out = renderHoy(ctx, data).value;
  assert.match(out, /panel shopping.*unavailable/);
  assert.match(out, /panel tasks/);
  assert.match(out, /noMatches/);
});

test('los formularios apuntan a las acciones del kiosco', () => {
  const out = renderHoy(ctx, data).value;
  assert.match(out, /action="\/kiosk\/TOKEN123\/actions"/);
  assert.match(out, /name="done" value="1"/);
});

test('Semana: una columna por día y la de hoy marcada', () => {
  const out = renderWeek(ctx, {
    now: data.now, today: '2026-12-14', members: data.members, weather: data.weather,
    days: { ok: true, value: [{ day: '2026-12-14', entries: [entry({})] }, { day: '2026-12-15', entries: [] }] },
  }).value;
  assert.equal((out.match(/<section class="day/g) ?? []).length, 2);
  assert.match(out, /day is-today/);
});

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

test('lista blanca de acciones', () => {
  assert.deepEqual(parseKioskAction(form({ action: 'task.toggle', id: 'a', done: '1' })), { action: 'task.toggle', id: 'a', done: true });
  assert.deepEqual(parseKioskAction(form({ action: 'note.add', body: ' hola ' })), { action: 'note.add', body: 'hola', color: 'yellow' });
  assert.equal(parseKioskAction(form({ action: 'shopping.add', list: 'todo.x', item: 'leche' }))?.action, 'shopping.add');
  for (const bad of [
    { action: 'event.create', title: 'x' },
    { action: 'task.delete', id: 'a' },
    { action: 'task.toggle', id: 'a', done: 'yes' },
    { action: 'shopping.add', item: 'sin lista' },
    { action: 'shopping.add', list: 'todo.x', item: 'x'.repeat(201) },
    { action: 'note.add', body: '   ' },
    {},
  ] as Record<string, string>[]) {
    assert.equal(parseKioskAction(form(bad)), null, JSON.stringify(bad));
  }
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
