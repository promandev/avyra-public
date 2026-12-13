/**
 * Vista previa del kiosco con datos inventados: el render, la hoja de estilos y
 * el guion de verdad, sin base de datos ni Home Assistant.
 *
 *   node scripts/kiosk-preview.ts [puerto]
 *   http://127.0.0.1:4178/kiosk/day            salvapantallas
 *   http://127.0.0.1:4178/kiosk/day?s=challenges
 *
 * Escenas: day, dusk, night, rain, empty y full (todo lo largo y lleno que puede llegar).
 */

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childBoards, weekStart, type ChallengeRow, type MarkRow } from '../src/lib/family-challenges-logic.ts';
import { kioskHeaders, renderPage } from '../src/lib/kiosk/html.ts';
import { renderKiosk } from '../src/lib/kiosk/render.ts';
import { parseSection, parseWeek } from '../src/lib/kiosk/sections.ts';
import type { KioskData, MemberView, WeatherIcon, WeatherView } from '../src/lib/kiosk/view.ts';
import { addDays, madridDate } from '../src/lib/madrid-time.ts';

const PORT = Number(process.argv[2] ?? 4178);
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const MESSAGES = JSON.parse(await readFile(new URL('../messages/es.json', import.meta.url), 'utf8')).kiosk as Record<string, string>;

const t = (key: string, values: Record<string, string | number> = {}) =>
  (MESSAGES[key] ?? `kiosk.${key}`).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));

const SCENES: Record<string, { at: string; icon: WeatherIcon; isDay: boolean; temp: number; empty?: boolean; full?: boolean }> = {
  day: { at: '2026-12-16T11:35:00Z', icon: 'partly', isDay: true, temp: 12 },
  dusk: { at: '2026-12-16T16:35:00Z', icon: 'clear', isDay: true, temp: 9 },
  night: { at: '2026-12-16T22:10:00Z', icon: 'clear', isDay: false, temp: 4 },
  rain: { at: '2026-12-16T09:20:00Z', icon: 'rain', isDay: true, temp: 7 },
  empty: { at: '2026-12-16T11:35:00Z', icon: 'cloudy', isDay: true, temp: 10, empty: true },
  full: { at: '2026-12-16T11:35:00Z', icon: 'snow', isDay: true, temp: -12, full: true },
  dawn: { at: '2026-12-16T07:25:00Z', icon: 'clear', isDay: true, temp: 3 },
  evening: { at: '2026-12-16T19:40:00Z', icon: 'clear', isDay: false, temp: 6 },
  fog: { at: '2026-12-16T10:05:00Z', icon: 'fog', isDay: true, temp: 8 },
  snowdusk: { at: '2026-12-16T16:30:00Z', icon: 'snow', isDay: true, temp: -1 },
};

const MEMBERS: MemberView[] = [
  { id: 'm1', name: 'Marta', color: '#7C4DFF', emoji: null, kind: 'adult' },
  { id: 'm2', name: 'Diego', color: '#0F9D8F', emoji: null, kind: 'adult' },
  { id: 'k1', name: 'Lucas', color: '#2F7DE1', emoji: '🦊', kind: 'child' },
  { id: 'k2', name: 'Vega', color: '#E0529C', emoji: '🐼', kind: 'child' },
];

type Entry = Extract<KioskData['calendar'], { ok: true }>['value']['days'][number]['entries'][number];

let serial = 0;
function entry(day: string, time: string | null, title: string, memberIds: string[], extra: Partial<Entry> = {}): Entry {
  const start = time ? new Date(`${day}T${time}:00+01:00`) : null;
  return {
    key: `e${++serial}`,
    source: 'event',
    sourceId: `e${serial}`,
    title,
    category: 'event',
    allDay: !time,
    day,
    startDay: day,
    endDay: day,
    start,
    end: start,
    memberIds,
    color: '#6236D9',
    readOnly: false,
    location: null,
    recurring: false,
    ...extra,
  };
}

function weather(scene: (typeof SCENES)[string], today: string): WeatherView {
  const icons: WeatherIcon[] = ['partly', 'clear', 'rain', 'cloudy', 'clear', 'fog', 'partly'];
  const hour = Number(scene.at.slice(11, 13)) + 1;
  return {
    icon: scene.icon,
    isDay: scene.isDay,
    temperature: scene.temp,
    feelsLike: scene.temp - 2,
    max: scene.temp + 3,
    min: scene.temp - 6,
    sunrise: '08:31',
    sunset: '17:51',
    hours: Array.from({ length: 12 }, (_, i) => ({
      hour: `${String((hour + i) % 24).padStart(2, '0')}:00`,
      temperature: scene.temp + Math.round(3 * Math.sin(i / 3)),
      icon: i > 7 ? 'clear' : scene.icon,
      isDay: (hour + i) % 24 >= 9 && (hour + i) % 24 < 18,
      rain: scene.icon === 'rain' ? 80 - i * 5 : i === 4 ? 30 : 0,
    })),
    days: icons.map((icon, i) => ({ day: addDays(today, i), icon, max: 13 - (i % 3), min: 3 + (i % 2), rain: icon === 'rain' ? 70 : 0 })),
  };
}

function calendar(today: string, week: number, empty: boolean) {
  const monday = addDays(weekStart(today), week * 7);
  const d = (i: number) => addDays(monday, i);
  const byDay: Entry[][] = empty
    ? [[], [], [], [], [], [], []]
    : [
        [entry(d(0), '17:00', 'Natación', ['k1'], { category: 'school' }), entry(d(0), '18:15', 'Inglés', ['k2'], { category: 'school' })],
        [entry(d(1), '09:30', 'Revisión del coche', ['m2']), entry(d(1), '17:30', 'Fútbol', ['k1'])],
        [
          entry(d(2), null, 'Excursión al museo', ['k1'], { category: 'school' }),
          entry(d(2), '13:00', 'Dentista', ['k2'], { category: 'medical', location: 'Clínica del parque' }),
          entry(d(2), '17:00', 'Natación', ['k1'], { category: 'school' }),
          entry(d(2), '19:30', 'Reunión de la comunidad', ['m1'], { source: 'calendar', category: null, location: 'Portal' }),
          entry(d(2), '21:00', 'Partido de Champions', [], { source: 'match', color: '#C8102E', category: null }),
        ],
        [entry(d(3), '10:00', 'Teletrabajo de Marta', ['m1'], { source: 'calendar', category: null })],
        [entry(d(4), '16:30', 'Cumpleaños de Leo en el parque de bolas', ['k1', 'k2'], { category: 'visit' })],
        [entry(d(5), null, 'Lola', ['k2'], { source: 'birthday', age: 6 }), entry(d(5), '14:00', 'Comida con los abuelos', [], { category: 'visit' })],
        [],
      ];
  return {
    week,
    days: byDay.map((entries, i) => ({ day: d(i), entries })),
    nextMatches: empty
      ? []
      : [
          entry(addDays(today, 5), '18:30', 'Atlético – Real Sociedad', [], { source: 'match', category: null }),
          entry(addDays(today, 9), '20:45', 'Estudiantes – Baskonia', [], { source: 'match', category: null }),
        ],
  };
}

function boards(today: string, empty: boolean) {
  if (empty) return [];
  const monday = weekStart(today);
  const make = (id: string, memberId: string, title: string, emoji: string, weekdays = [0, 1, 2, 3, 4, 5, 6]): ChallengeRow => ({
    id,
    memberId,
    title,
    emoji,
    weekdays,
  });
  const challenges = [
    make('c1', 'k1', 'Hacer la cama', '🛏️'),
    make('c2', 'k1', 'Leer 15 minutos', '📚'),
    make('c3', 'k1', 'Recoger los juguetes', '🧸'),
    make('c4', 'k1', 'Preparar la mochila', '🎒', [0, 1, 2, 3, 6]),
    make('c5', 'k2', 'Lavarse los dientes', '🦷'),
    make('c6', 'k2', 'Poner la mesa', '🍽️'),
    make('c7', 'k2', 'Vestirse sola', '👕', [0, 1, 2, 3, 4]),
  ];
  const levels = ['green', 'green', 'orange', 'green', 'red'] as const;
  const marks: MarkRow[] = [];
  challenges.forEach((c, i) => {
    for (let n = 0; n < 2; n++) marks.push({ challengeId: c.id, day: addDays(monday, n), level: levels[(i + n * 2) % 5]! });
  });
  // Hoy: unas marcadas y otras sin marcar.
  marks.push({ challengeId: 'c1', day: today, level: 'green' });
  marks.push({ challengeId: 'c2', day: today, level: 'orange' });
  marks.push({ challengeId: 'c5', day: today, level: 'green' });
  marks.push({ challengeId: 'c6', day: today, level: 'green' });
  marks.push({ challengeId: 'c7', day: today, level: 'green' });

  return childBoards(
    MEMBERS,
    {
      challenges,
      marks,
      rewards: [
        { memberId: 'k1', goal: 15, prize: 'Peli del viernes' },
        { memberId: 'k2', goal: 8, prize: 'Ir a patinar' },
      ],
    },
    monday,
  );
}

const MORE_CHILDREN: MemberView[] = [
  { id: 'k3', name: 'Maximiliano José', color: '#0F9D58', emoji: null, kind: 'child' },
  { id: 'k4', name: 'Nora', color: '#D9730D', emoji: '🦄', kind: 'child' },
];

/** Infla los datos del día normal: semanas cargadas, textos largos y cuatro niños. */
function crowd(d: KioskData): KioskData {
  const long = 'Reunión de seguimiento con la tutora para hablar de las actividades extraescolares';
  if (d.calendar.ok) {
    for (const day of d.calendar.value.days) {
      const extra = [long, 'Logopeda', 'Judo', 'Catequesis', 'Ortodoncista', 'Cumpleaños de Irene'].map((title, i) =>
        entry(day.day, `${String(9 + i).padStart(2, '0')}:00`, title, i % 2 ? ['k1', 'k2', 'm1'] : ['k2'], {
          location: i === 0 ? 'Centro cívico del barrio, sala polivalente de la segunda planta' : null,
        }),
      );
      day.entries.push(...extra);
    }
    d.calendar.value.nextMatches.push(entry(addDays(d.today, 12), '12:00', 'Club Deportivo de la Sierra – Unión Balonmano', [], { source: 'match' }));
  }
  if (d.challenges.ok) {
    const [first, second] = d.challenges.value;
    if (first && second) {
      first.challenges.push(
        ...first.challenges.map((c, i) => ({ ...c, id: `${c.id}b`, title: i === 0 ? 'Recoger la habitación entera antes de cenar sin protestar' : c.title })),
      );
      first.greens = 17;
      d.challenges.value.push({ ...second, member: MORE_CHILDREN[0]! }, { ...first, member: MORE_CHILDREN[1]!, reward: null });
    }
  }
  if (d.tasks.ok) {
    for (const group of d.tasks.value) {
      group.items.push(...group.items.map((it, i) => ({ ...it, task: { ...it.task, id: `${it.task.id}b${i}`, title: `${it.task.title} y después revisar que todo ha quedado en su sitio` } })));
      group.items.push(...group.items.map((it, i) => ({ ...it, task: { ...it.task, id: `${it.task.id}c${i}` } })));
    }
  }
  if (d.notes.ok) {
    d.notes.value.push(
      ...d.notes.value.map((n, i) => ({ ...n, id: `${n.id}b`, body: i === 0 ? `${long}. ${long}. ${long}.` : n.body })),
      ...d.notes.value.map((n) => ({ ...n, id: `${n.id}c` })),
    );
  }
  if (d.shopping.ok && d.shopping.value) {
    const items = d.shopping.value.items;
    items.push(...items.map((it, i) => ({ ...it, uid: `${it.uid}b`, summary: i === 0 ? 'Leche sin lactosa de la marca que le gusta a la abuela' : it.summary })));
    items.push(...items.map((it) => ({ ...it, uid: `${it.uid}c` })));
  }
  if (d.home.ok && d.home.value) {
    d.home.value.rooms.push(...['Cocina', 'Despacho', 'Buhardilla', 'Cuarto de la plancha'].map((name) => ({ name, temperature: 19.5 })));
  }
  return d;
}

function data(sceneName: string, url: URL): KioskData {
  const scene = SCENES[sceneName] ?? SCENES.day!;
  const built = base(sceneName, url);
  return scene.full ? crowd(built) : built;
}

function base(sceneName: string, url: URL): KioskData {
  const scene = SCENES[sceneName] ?? SCENES.day!;
  const now = new Date(scene.at);
  const today = madridDate(now);
  const section = parseSection(url.searchParams.get('s')) ?? 'calendar';
  const week = parseWeek(url.searchParams.get('w'));
  const empty = scene.empty === true;
  const task = (id: string, title: string, emoji: string | null, done: boolean, overdue = false) => ({
    task: { id, title, emoji },
    done,
    overdue,
  });
  return {
    now,
    today,
    section,
    saver: !url.searchParams.has('s'),
    members: MEMBERS,
    weather: empty ? { ok: false } : { ok: true, value: weather(scene, today) },
    home: empty
      ? { ok: false }
      : {
          ok: true,
          value: {
            average: 20.8,
            rooms: [
              { name: 'Salón', temperature: 21.5 },
              { name: 'Dormitorio', temperature: 20 },
              { name: 'Habitación de los niños', temperature: 21 },
            ],
          },
        },
    calendar: { ok: true, value: calendar(today, week, empty) },
    challenges: { ok: true, value: boards(today, empty) },
    tasks: {
      ok: true,
      value: empty
        ? []
        : ([
            { memberId: 'm1', items: [task('t1', 'Sacar la basura', '🗑️', false, true), task('t2', 'Poner la lavadora', '🧺', false), task('t3', 'Regar las plantas', '🌱', true)] },
            { memberId: 'm2', items: [task('t4', 'Hacer la compra', '🛒', false), task('t5', 'Fregar', null, true)] },
            { memberId: null, items: [task('t6', 'Dar de comer al gato', '🐈', false)] },
          ] as unknown as Extract<KioskData['tasks'], { ok: true }>['value']),
    },
    notes: {
      ok: true,
      value: empty
        ? []
        : [
            { id: 'n1', body: 'El fontanero viene el viernes a las 10', color: 'yellow', pinned: true, authorName: 'Marta' },
            { id: 'n2', body: 'Quedan lentejas en la nevera', color: 'green', pinned: false, authorName: 'Diego' },
            { id: 'n3', body: 'Llevar el chándal el jueves', color: 'blue', pinned: false, authorName: 'Marta' },
            { id: 'n4', body: '¡Te quiero, mamá!', color: 'pink', pinned: false, authorName: 'Salón' },
          ],
    },
    shopping: empty
      ? { ok: false }
      : {
          ok: true,
          value: {
            listId: 'todo.demo',
            listName: 'Lista de la compra',
            items: ['Leche', 'Huevos', 'Pan de molde', 'Manzanas', 'Arroz', 'Detergente', 'Yogures naturales', 'Café'].map((summary, i) => ({
              uid: `u${i}`,
              summary,
              done: i > 5,
            })),
          },
        },
    screen: { away: false, override: 'auto', offStart: 0, offEnd: 480, dayBrightness: 80, nightBrightness: 15 },
  };
}

function page(scene: string, url: URL): string {
  const d = data(scene, url);
  const markup = renderKiosk({ t, locale: 'es-ES', token: scene }, d);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }).format(d.now));
  return renderPage({
    lang: 'es',
    title: t('title'),
    bodyClass: [hour >= 22 || hour < 7 ? 'night' : '', d.saver ? 'saving' : ''].join(' ').trim(),
    version: 'preview',
    content: markup.root,
    overlay: markup.saver,
    reloadUrl: `/kiosk/${scene}`,
    offlineText: t('offline'),
    errorText: t('actionError'),
    data: { locale: 'es-ES', section: d.section, week: String(parseWeek(url.searchParams.get('w'))) },
  });
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const kiosk = /^\/kiosk\/([a-z]+)(\/actions|\/week)?$/.exec(url.pathname);
  if (kiosk) {
    const [, scene, sub] = kiosk;
    if (sub === '/actions') {
      // No guarda nada: sólo contesta como si hubiera ido bien.
      req.resume();
      const json = req.headers.accept?.includes('application/json');
      res.writeHead(json ? 200 : 303, json ? { 'Content-Type': 'application/json' } : { Location: `/kiosk/${scene}?s=calendar` });
      res.end(json ? '{"ok":true}' : '');
      return;
    }
    const headers = Object.fromEntries(kioskHeaders({ production: false, contentType: 'text/html; charset=utf-8' }));
    res.writeHead(200, headers);
    res.end(page(scene!, url));
    return;
  }
  const file = normalize(join(PUBLIC, url.pathname));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}/kiosk/day`));
