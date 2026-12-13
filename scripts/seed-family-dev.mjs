#!/usr/bin/env node
/**
 * Datos de juguete para probar la sección Familia y el kiosco en desarrollo.
 *
 * Crea un hogar desechable con un usuario, varias personas, eventos, tareas,
 * notas y una pantalla de kiosco, e imprime la dirección del kiosco. Todo es
 * inventado: nunca se copian datos reales. Volver a ejecutarlo sustituye el hogar
 * de prueba anterior.
 *
 * Sólo contra una base de datos en esta máquina; se niega en producción.
 *
 * Uso:
 *   DATABASE_URL=postgres://<usuario>:<clave>@127.0.0.1:5432/base \
 *     node scripts/seed-family-dev.mjs [--base http://192.0.2.10:3000]
 *
 * Con `ENCRYPTION_KEY` en el entorno (la misma que use la app) sigue además a los
 * dos equipos de fútbol, para ver el panel de partidos.
 */

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const DEMO_EMAIL = 'familia-demo@example.com';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function refuse(reason) {
  console.error(`seed-family-dev: ${reason}. No se ha tocado nada.`);
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') refuse('NODE_ENV es "production"');

const url = process.env.DATABASE_URL;
if (!url) refuse('falta DATABASE_URL');

let parsed;
try {
  parsed = new URL(url);
} catch {
  refuse('DATABASE_URL no es una URL válida');
}
// `?host=` manda sobre el nombre de la URL al conectar, así que tampoco se admite.
if (!LOCAL_HOSTS.has(parsed.hostname) || parsed.searchParams.has('host')) {
  refuse('DATABASE_URL no apunta a una base de datos de esta máquina');
}

const { values: flags } = parseArgs({ options: { base: { type: 'string' } } });
const base = (flags.base ?? 'http://localhost:3000').replace(/\/+$/, '');

// Se importan después de las comprobaciones: rechazar no necesita nada instalado.
const { default: postgres } = await import('postgres');
const { default: argon2 } = await import('argon2');

const newId = () => {
  const ts = Date.now().toString(16).padStart(12, '0');
  const rand = randomBytes(10).toString('hex');
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7${rand.slice(0, 3)}-${rand.slice(3, 7)}-${rand.slice(7, 19)}`;
};

/** El mismo formato que `lib/crypto.ts`: base64(iv | etiqueta | cifrado). */
const encrypt = (plain, key) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
};

/** Día civil de Madrid como `YYYY-MM-DD`, desplazado `offset` días. */
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
const day = (offset) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** Instante de las `hh:mm` de Madrid de ese día. */
const at = (dayIso, hh, mm = 0) => {
  const wall = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  for (const offset of ['+02:00', '+01:00']) {
    const candidate = new Date(`${dayIso}T${wall}:00${offset}`);
    const shown = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(candidate);
    if (shown === wall) return candidate;
  }
  return new Date(`${dayIso}T${wall}:00+01:00`);
};

const sql = postgres(url, { max: 1, onnotice: () => {} });
const password = `Demo-${randomBytes(9).toString('base64url')}1`;
const token = randomBytes(32).toString('base64url');
const userId = newId();
const householdId = newId();

try {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  await sql.begin(async (tx) => {
    const [previous] = await tx`SELECT id FROM users WHERE email = ${DEMO_EMAIL}`;
    if (previous) {
      await tx`DELETE FROM households WHERE owner_id = ${previous.id}`;
      await tx`DELETE FROM users WHERE id = ${previous.id}`;
    }

    await tx`
      INSERT INTO users (id, email, password_hash, display_name, email_verified_at)
      VALUES (${userId}, ${DEMO_EMAIL}, ${passwordHash}, 'Demo', now())`;
    await tx`
      INSERT INTO households (id, name, owner_id, address)
      VALUES (${householdId}, 'Casa de pruebas', ${userId}, 'Madrid')`;
    await tx`
      INSERT INTO household_members (household_id, user_id, role, joined_at)
      VALUES (${householdId}, ${userId}, 'owner', now())`;

    // Una persona cumple años hoy para que se vea el aviso de cumpleaños.
    const birthdayToday = `2018-${today.slice(5) === '02-29' ? '02-28' : today.slice(5)}`;
    const people = [
      { key: 'ada', name: 'Ada', kind: 'adult', color: '#0091FF', emoji: '🦊', birth: null, user: userId },
      { key: 'bruno', name: 'Bruno', kind: 'adult', color: '#30A46C', emoji: '🐻', birth: null, user: null },
      { key: 'cira', name: 'Cira', kind: 'child', color: '#6E56CF', emoji: '🦄', birth: birthdayToday, user: null },
      { key: 'dani', name: 'Dani', kind: 'child', color: '#E5484D', emoji: '🐼', birth: null, user: null },
    ];
    const ids = {};
    for (const [i, p] of people.entries()) {
      ids[p.key] = newId();
      await tx`
        INSERT INTO family_members (id, household_id, name, kind, color, emoji, birth_date, user_id, sort_order)
        VALUES (${ids[p.key]}, ${householdId}, ${p.name}, ${p.kind}, ${p.color}, ${p.emoji}, ${p.birth}, ${p.user}, ${i})`;
    }

    const addEvent = async (event, who = []) => {
      const id = newId();
      await tx`INSERT INTO family_events ${tx({ id, household_id: householdId, created_by_user_id: userId, ...event })}`;
      for (const key of who) {
        await tx`INSERT INTO family_event_members (event_id, member_id) VALUES (${id}, ${ids[key]})`;
      }
    };
    const timed = (title, category, offset, hh, mm, extra = {}) => ({
      title,
      category,
      starts_at: at(day(offset), hh, mm),
      ends_at: at(day(offset), hh + 1, mm),
      ...extra,
    });

    await addEvent(timed('Revisión dental', 'medical', 0, 17, 30, { location: 'Clínica <Centro> & Co' }), ['cira']);
    await addEvent(timed('Cena en casa de los abuelos', 'visit', 0, 21, 0), ['ada', 'bruno', 'cira']);
    await addEvent(timed('Tutoría del cole', 'school', 1, 9, 15, { remind_minutes: 60 }), ['bruno']);
    await addEvent(timed('Natación', 'event', 2, 18, 0, { rrule: 'FREQ=WEEKLY' }), ['cira']);
    await addEvent(timed('Fontanero', 'other', 4, 10, 0), ['ada']);
    await addEvent(
      { title: 'Excursión de fin de semana', category: 'event', all_day: true, start_date: day(5), end_date: day(6) },
      ['ada', 'bruno', 'cira'],
    );

    const addTask = (title, emoji, member, schedule, extra = {}) =>
      tx`INSERT INTO family_tasks ${tx({
        id: newId(),
        household_id: householdId,
        title,
        emoji,
        member_id: member ? ids[member] : null,
        schedule,
        created_by_user_id: userId,
        ...extra,
      })}`;
    await addTask('Sacar la basura', '🗑️', 'bruno', 'daily');
    await addTask('Preparar la mochila', '🎒', 'cira', 'daily');
    await addTask('Regar las plantas', '🌱', null, 'once', { due_date: day(0) });
    await addTask('Devolver el libro', '📚', 'ada', 'once', { due_date: day(-1) });

    const addNote = (body, color, pinned = false) =>
      tx`INSERT INTO family_notes (id, household_id, body, color, pinned, author_user_id, author_name)
         VALUES (${newId()}, ${householdId}, ${body}, ${color}, ${pinned}, ${userId}, 'Demo')`;
    await addNote('El pan está en el congelador', 'yellow', true);
    await addNote('¡Feliz cumple, Cira! 🎂', 'pink');
    await addNote('Llamar al seguro <antes del viernes>', 'blue');

    // Retos de los niños, con las caritas de los días de esta semana ya pasados.
    const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
    const faces = ['green', 'green', 'orange', 'green', 'red'];
    const challenges = [
      ['cira', 'Hacer la cama', '🛏️', [0, 1, 2, 3, 4, 5, 6]],
      ['cira', 'Leer 15 minutos', '📚', [0, 1, 2, 3, 4, 5, 6]],
      ['cira', 'Preparar la mochila', '🎒', [0, 1, 2, 3, 6]],
      ['dani', 'Lavarse los dientes', '🦷', [0, 1, 2, 3, 4, 5, 6]],
      ['dani', 'Recoger los juguetes', '🧸', [0, 1, 2, 3, 4, 5, 6]],
    ];
    for (const [i, [member, title, emoji, weekdays]] of challenges.entries()) {
      const id = newId();
      await tx`INSERT INTO family_challenges ${tx({
        id,
        household_id: householdId,
        member_id: ids[member],
        title,
        emoji,
        weekdays,
        sort_order: i,
        created_by_user_id: userId,
      })}`;
      for (let d = 0; d < weekday; d++) {
        if (!weekdays.includes(d)) continue;
        await tx`INSERT INTO family_challenge_marks (challenge_id, day, level, by_user_id)
                 VALUES (${id}, ${day(d - weekday)}, ${faces[(i + d) % faces.length]}, ${userId})`;
      }
    }
    await tx`INSERT INTO family_rewards (member_id, household_id, goal, prize)
             VALUES (${ids.cira}, ${householdId}, 12, 'Peli del viernes')`;

    const key = process.env.ENCRYPTION_KEY;
    const teams = [
      ['atletico-madrid', 'Atlético de Madrid', '#CB3524'],
      ['ca-osasuna', 'CA Osasuna', '#0A346F'],
    ];
    for (const [preset, name, color] of key ? teams : []) {
      await tx`
        INSERT INTO family_calendars (id, household_id, kind, name, url_enc, url_host, color, preset)
        VALUES (${newId()}, ${householdId}, 'football', ${name},
                ${encrypt(`https://ics.fixtur.es/v2/${preset}.ics`, key)}, 'ics.fixtur.es', ${color}, ${preset})`;
    }

    await tx`
      INSERT INTO kiosk_devices (id, household_id, name, locale, token_hash, created_by_user_id)
      VALUES (${newId()}, ${householdId}, 'iPad de pruebas', 'es',
              ${createHash('sha256').update(token).digest('hex')}, ${userId})`;
  });

  console.log('Hogar de pruebas creado.');
  console.log(`  App:    ${base}/login  →  ${DEMO_EMAIL} / ${password}`);
  console.log(`  Kiosco: ${base}/kiosk/${token}`);
} finally {
  await sql.end();
}
