import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTasksByMember, tasksForDay, type CompletionRow, type TaskRow } from './family-tasks-logic.ts';

const t = (over: Partial<TaskRow> & { id: string }): TaskRow => ({
  title: over.id, emoji: null, memberId: null, schedule: 'once', weekdays: [], dueDate: null, ...over,
});

const basura = t({ id: 'basura', schedule: 'weekly', weekdays: [1, 3], memberId: 'dad' });   // mar, jue
const dientes = t({ id: 'dientes', schedule: 'daily', emoji: '🦷', memberId: 'leo' });
const regalo = t({ id: 'regalo', dueDate: '2026-12-10' });
const llamar = t({ id: 'llamar' }); // sin fecha

const ids = (r: ReturnType<typeof tasksForDay>) => r.map((x) => x.task.id).sort();

test('semanal sólo toca sus días; diaria todos', () => {
  // 2026-12-15 martes, 2026-12-16 miércoles
  assert.deepEqual(ids(tasksForDay([basura, dientes], [], '2026-12-15')), ['basura', 'dientes']);
  assert.deepEqual(ids(tasksForDay([basura, dientes], [], '2026-12-16')), ['dientes']);
});

test('hecha un día, pendiente al siguiente', () => {
  const done: CompletionRow[] = [{ taskId: 'dientes', day: '2026-12-14' }];
  assert.equal(tasksForDay([dientes], done, '2026-12-14')[0]!.done, true);
  assert.equal(tasksForDay([dientes], done, '2026-12-15')[0]!.done, false);
});

test('deshacer = quitar la fila: vuelve a pendiente', () => {
  assert.equal(tasksForDay([dientes], [], '2026-12-14')[0]!.done, false);
});

test('puntual atrasada sale marcada como tal; sin fecha sale siempre', () => {
  const r = tasksForDay([regalo, llamar], [], '2026-12-12');
  assert.deepEqual(r.map((x) => [x.task.id, x.overdue]), [['regalo', true], ['llamar', false]]);
});

test('puntual con fecha futura no sale hoy', () => {
  assert.deepEqual(tasksForDay([t({ id: 'futura', dueDate: '2026-12-20' })], [], '2026-12-12'), []);
  assert.equal(tasksForDay([t({ id: 'futura', dueDate: '2026-12-20' })], [], '2026-12-20')[0]!.overdue, false);
});

test('puntual hecha: marcada el día que se hizo y fuera de la lista después', () => {
  const done: CompletionRow[] = [{ taskId: 'regalo', day: '2026-12-12' }];
  assert.deepEqual(tasksForDay([regalo], done, '2026-12-12').map((x) => x.done), [true]);
  assert.deepEqual(tasksForDay([regalo], done, '2026-12-13'), []);
});

test('recorre días consecutivos: diaria + puntual atrasada + semanal', () => {
  const comp: CompletionRow[] = [{ taskId: 'dientes', day: '2026-12-14' }, { taskId: 'regalo', day: '2026-12-15' }];
  const d14 = tasksForDay([basura, dientes, regalo], comp, '2026-12-14'); // lunes
  assert.deepEqual(d14.map((x) => [x.task.id, x.done, x.overdue]).sort(), [['dientes', true, false], ['regalo', false, true]]);
  const d15 = tasksForDay([basura, dientes, regalo], comp, '2026-12-15'); // martes
  assert.deepEqual(d15.map((x) => [x.task.id, x.done]).sort(), [['basura', false], ['dientes', false], ['regalo', true]]);
});

test('agrupa por persona, «Cualquiera» al final, atrasadas primero y hechas al final', () => {
  const comp: CompletionRow[] = [{ taskId: 'dientes', day: '2026-12-15' }];
  const items = tasksForDay([basura, dientes, regalo, llamar, t({ id: 'otra', memberId: 'leo' })], comp, '2026-12-15');
  const groups = groupTasksByMember(items, ['leo', 'dad', 'mum']);
  assert.deepEqual(groups.map((g) => g.memberId), ['leo', 'dad', null]);
  assert.deepEqual(groups[0]!.items.map((x) => x.task.id), ['otra', 'dientes']); // hecha al final
  assert.deepEqual(groups[2]!.items.map((x) => x.task.id), ['regalo', 'llamar']); // atrasada primero
});

test('tarea de una persona que ya no existe pasa a «Cualquiera»', () => {
  const g = groupTasksByMember(tasksForDay([dientes], [], '2026-12-15'), ['dad']);
  assert.deepEqual(g.map((x) => x.memberId), [null]);
});

import { parseTaskInput } from './family-tasks-logic.ts';

test('formulario de tarea: diaria con emoji y persona', () => {
  const r = parseTaskInput({ title: ' Lavarse los dientes ', emoji: '🦷', memberId: 'leo', schedule: 'daily', weekdays: [1], dueDate: '2026-12-20' });
  assert.deepEqual(r, { ok: true, value: { title: 'Lavarse los dientes', emoji: '🦷', memberId: 'leo', schedule: 'daily', weekdays: [], dueDate: null } });
});

test('formulario de tarea: semanal necesita días; puntual conserva su fecha', () => {
  assert.deepEqual(parseTaskInput({ title: 'Basura', schedule: 'weekly', weekdays: [] }), { ok: false, error: 'weekdays_required' });
  const w = parseTaskInput({ title: 'Basura', schedule: 'weekly', weekdays: [3, 1, 1] });
  assert.ok(w.ok && w.value.weekdays.join() === '1,3');
  const o = parseTaskInput({ title: 'Regalo', schedule: 'once', dueDate: '2026-12-24', memberId: '' });
  assert.ok(o.ok && o.value.dueDate === '2026-12-24' && o.value.memberId === null);
});

test('formulario de tarea: errores', () => {
  assert.deepEqual(parseTaskInput({ title: '  ', schedule: 'once' }), { ok: false, error: 'title_required' });
  assert.deepEqual(parseTaskInput({ title: 'x'.repeat(81), schedule: 'once' }), { ok: false, error: 'title_too_long' });
  assert.deepEqual(parseTaskInput({ title: 'x', schedule: 'once', dueDate: '2026-13-01' }), { ok: false, error: 'invalid_date' });
  assert.deepEqual(parseTaskInput({ title: 'x', schedule: 'monthly' }), { ok: false, error: 'invalid' });
});
