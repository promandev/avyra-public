import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anniversaryIn, birthdaysBetween } from './family-birthdays.ts';

const leo = { id: 'leo', name: 'Leo', birthDate: '2023-12-15' };

test('cumpleaños de esta semana con la edad que cumple', () => {
  const r = birthdaysBetween([leo], '2026-12-12', '2026-12-18');
  assert.deepEqual(r, [{ memberId: 'leo', name: 'Leo', day: '2026-12-15', age: 3 }]);
});

test('fuera de la ventana no sale', () => {
  assert.deepEqual(birthdaysBetween([leo], '2026-12-16', '2026-12-31'), []);
});

test('fecha de nacimiento futura: nada hasta que pasa', () => {
  const baby = { id: 'b', name: 'Bebé', birthDate: '2027-01-20' };
  assert.deepEqual(birthdaysBetween([baby], '2026-12-12', '2027-03-01'), []);
  // el año de nacimiento no es un cumpleaños: el primero es al año siguiente
  const next = birthdaysBetween([baby], '2028-01-01', '2028-02-01');
  assert.deepEqual(next.map((b) => [b.day, b.age]), [['2028-01-20', 1]]);
});

test('29 de febrero: el 28 en años no bisiestos y el 29 en los bisiestos', () => {
  assert.equal(anniversaryIn(2027, '2020-02-29'), '2027-02-28');
  assert.equal(anniversaryIn(2028, '2020-02-29'), '2028-02-29');
  const m = { id: 'x', name: 'X', birthDate: '2020-02-29' };
  assert.deepEqual(birthdaysBetween([m], '2027-02-01', '2027-03-01').map((b) => [b.day, b.age]), [['2027-02-28', 7]]);
});

test('ventana que cruza de año y varias personas ordenadas', () => {
  const a = { id: 'a', name: 'Ana', birthDate: '1990-01-02' };
  const b = { id: 'b', name: 'Beto', birthDate: '1988-12-30' };
  const r = birthdaysBetween([a, b], '2026-12-28', '2027-01-05');
  assert.deepEqual(r.map((x) => [x.name, x.day, x.age]), [['Beto', '2026-12-30', 38], ['Ana', '2027-01-02', 37]]);
});

test('sin fecha o con fecha inválida no produce nada', () => {
  const bad = [
    { id: '1', name: 'A', birthDate: null },
    { id: '2', name: 'B', birthDate: '2020-02-30' },
    { id: '3', name: 'C', birthDate: 'nope' },
  ];
  assert.deepEqual(birthdaysBetween(bad, '2026-01-01', '2026-12-31'), []);
});
