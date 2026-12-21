import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import {
  buildSilentFragment,
  HlsBufferRegistry,
  type HlsBufferConfig,
  type HlsBufferLogEntry,
  parseInit,
  parseMoof,
  SegmentAssembler,
  splitFragments,
  type AssembledSegment,
  type InitInfo,
} from './hls-buffer.ts';

// ─── Cajas sintéticas (nunca bytes reales de una cámara) ─────────────────────

function u8(...b: number[]): Uint8Array {
  return Uint8Array.from(b);
}
function u16(n: number): Uint8Array {
  return u8((n >> 8) & 0xff, n & 0xff);
}
function u32(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n);
  return out;
}
function u64(n: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n));
  return out;
}
function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = cat(...parts);
  return cat(u32(8 + body.length), new TextEncoder().encode(type), body);
}
function full(type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  return box(type, u32((version << 24) | flags), ...parts);
}
/** Longitud de descriptor con 4 bytes, como la escribe go2rtc (0x80 0x80 0x80 len). */
function desc(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const body = cat(...parts);
  return cat(u8(tag, 0x80, 0x80, 0x80, body.length), body);
}

const SYNC = 0x0200_0000;
const NON_SYNC = 0x0101_0000;
const VIDEO = 1;
const AUDIO = 2;

interface InitOpts {
  videoTs?: number;
  audio?: { ts?: number; asc?: number[] } | null;
  trexVideoFlags?: number;
}

function trak(id: number, timescale: number, handler: string, stbl?: Uint8Array): Uint8Array {
  return box(
    'trak',
    full('tkhd', 0, 3, u32(0), u32(0), u32(id), new Uint8Array(68)),
    box(
      'mdia',
      full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(0), u32(0)),
      full('hdlr', 0, 0, u32(0), new TextEncoder().encode(handler), new Uint8Array(13)),
      box('minf', stbl ?? box('stbl')),
    ),
  );
}

function mp4aStbl(ts: number, asc: number[]): Uint8Array {
  const esds = full(
    'esds',
    0,
    0,
    desc(0x03, u16(0), u8(0), desc(0x04, u8(0x40, 0x15), u8(0, 0, 0), u32(0), u32(0), desc(0x05, u8(...asc)))),
  );
  const mp4a = box('mp4a', new Uint8Array(6), u16(1), new Uint8Array(8), u16(1), u16(16), u16(0), u16(0), u32(ts << 16), esds);
  return box('stbl', full('stsd', 0, 0, u32(1), mp4a));
}

function makeInit(opts: InitOpts = {}): Uint8Array {
  const videoTs = opts.videoTs ?? 90_000;
  const traks = [trak(VIDEO, videoTs, 'vide')];
  const trex = [full('trex', 0, 0, u32(VIDEO), u32(1), u32(0), u32(0), u32(opts.trexVideoFlags ?? 0))];
  if (opts.audio !== null) {
    const ts = opts.audio?.ts ?? 16_000;
    traks.push(trak(AUDIO, ts, 'soun', mp4aStbl(ts, opts.audio?.asc ?? [0x14, 0x08])));
    trex.push(full('trex', 0, 0, u32(AUDIO), u32(1), u32(0), u32(0), u32(0)));
  }
  return cat(box('ftyp', new TextEncoder().encode('iso5'), u32(0)), box('moov', ...traks, box('mvex', ...trex)));
}

type FlagSource = 'tfhd' | 'first' | 'sample' | 'trex';

interface FragOpts {
  track: number;
  bdt: number | null;
  durations: number[];
  sync?: boolean;
  source?: FlagSource;
  size?: number;
  tfdtVersion?: number;
}

/** Fragmento al estilo de go2rtc (una muestra, defaults en el `tfhd`) o con otras fuentes de flags. */
function frag(o: FragOpts): Uint8Array {
  const source = o.source ?? 'tfhd';
  const flags = o.sync ? SYNC : NON_SYNC;
  const size = o.size ?? (o.track === VIDEO ? (o.sync ? 1000 : 100) : 20);
  const n = o.durations.length;
  const single = n === 1;

  let tfFlags = 0x02_0000 | 0x10;
  const tfFields: Uint8Array[] = [u32(o.track)];
  if (single) {
    tfFlags |= 0x08;
    tfFields.push(u32(o.durations[0] ?? 0));
  }
  tfFields.push(u32(size));
  // Con 'first' el default dice lo contrario, para comprobar que manda first_sample_flags.
  if (source === 'tfhd') {
    tfFlags |= 0x20;
    tfFields.push(u32(flags));
  } else if (source === 'first' || source === 'sample') {
    tfFlags |= 0x20;
    tfFields.push(u32(o.sync ? NON_SYNC : SYNC));
  }
  const tfhd = full('tfhd', 0, tfFlags, ...tfFields);
  const tfdt = o.bdt === null ? new Uint8Array(0) : full('tfdt', o.tfdtVersion ?? 1, 0, (o.tfdtVersion ?? 1) === 1 ? u64(o.bdt) : u32(o.bdt));

  let trFlags = 0x001;
  const trFields: Uint8Array[] = [u32(n), u32(0)];
  if (source === 'first') {
    trFlags |= 0x004;
    trFields.push(u32(flags));
  }
  if (!single) trFlags |= 0x100;
  if (source === 'sample') trFlags |= 0x400;
  for (let i = 0; i < n; i++) {
    if (!single) trFields.push(u32(o.durations[i] ?? 0));
    if (source === 'sample') trFields.push(u32(i === 0 ? flags : NON_SYNC));
  }
  const trun = full('trun', 0, trFlags, ...trFields);
  const moofNoOffset = box('moof', full('mfhd', 0, 0, u32(1)), box('traf', tfhd, tfdt, trun));
  // data_offset relativo al moof: tamaño del moof + cabecera del mdat.
  const trunAt = moofNoOffset.length - trun.length;
  new DataView(moofNoOffset.buffer).setUint32(trunAt + 16, moofNoOffset.length + 8);
  return cat(moofNoOffset, box('mdat', new Uint8Array(size * n).fill(o.track)));
}

const V = 4500; // 50 ms a 90 kHz
const A = 1024; // una trama AAC a 16 kHz (64 ms)

function videoFrag(i: number, sync: boolean): Uint8Array {
  return frag({ track: VIDEO, bdt: i * V, durations: [V], sync });
}

function audioFrag(k: number): Uint8Array {
  return frag({ track: AUDIO, bdt: k * A, durations: [A], sync: true });
}

/** Partes de cada segmento ya leídas: [pista, tfdt, duración]. */
function decode(seg: AssembledSegment, init: InitInfo) {
  return splitFragments(seg.bytes).map((f) => {
    const t = parseMoof(f, init)[0];
    assert.ok(t);
    return t;
  });
}

// ─── Lector ─────────────────────────────────────────────────────────────────

describe('parseInit', () => {
  test('lee pistas, timescales, defaults del trex y la configuración AAC', () => {
    const info = parseInit(makeInit({ trexVideoFlags: NON_SYNC }));
    assert.equal(info.videoTrackId, VIDEO);
    assert.deepEqual(
      [...info.tracks.values()].map((t) => [t.id, t.handler, t.timescale]),
      [
        [VIDEO, 'vide', 90_000],
        [AUDIO, 'soun', 16_000],
      ],
    );
    assert.equal(info.tracks.get(VIDEO)?.defaultFlags, NON_SYNC);
    assert.deepEqual(info.tracks.get(AUDIO)?.aac, { objectType: 2, sampleRate: 16_000, channels: 1 });
  });

  test('sin moov falla', () => {
    assert.throws(() => parseInit(box('ftyp', u32(0))), /moov/);
  });
});

describe('parseMoof: de dónde sale el flag de sincronía', () => {
  const info = parseInit(makeInit());
  for (const source of ['tfhd', 'first', 'sample'] as const) {
    test(`desde ${source}`, () => {
      const key = parseMoof(frag({ track: VIDEO, bdt: 0, durations: [V], sync: true, source }), info)[0];
      const p = parseMoof(frag({ track: VIDEO, bdt: V, durations: [V], sync: false, source }), info)[0];
      assert.equal(key?.firstSync, true);
      assert.equal(p?.firstSync, false);
    });
  }

  test('desde el default del trex cuando el fragmento no trae flags', () => {
    const nonSyncTrex = parseInit(makeInit({ trexVideoFlags: NON_SYNC }));
    const syncTrex = parseInit(makeInit({ trexVideoFlags: 0 }));
    const f = frag({ track: VIDEO, bdt: 0, durations: [V], source: 'trex' });
    assert.equal(parseMoof(f, nonSyncTrex)[0]?.firstSync, false);
    assert.equal(parseMoof(f, syncTrex)[0]?.firstSync, true);
  });

  test('suma duraciones por muestra y lee tfdt v0 y v1', () => {
    const multi = parseMoof(frag({ track: VIDEO, bdt: 123, durations: [100, 200, 300], sync: true, tfdtVersion: 0 }), info)[0];
    assert.equal(multi?.duration, 600);
    assert.equal(multi?.samples, 3);
    assert.equal(multi?.baseDecodeTime, 123);
    const big = parseMoof(frag({ track: VIDEO, bdt: 2 ** 40, durations: [V], sync: true }), info)[0];
    assert.equal(big?.baseDecodeTime, 2 ** 40);
  });
});

test('splitFragments descarta lo previo al primer moof y separa cada moof+mdat', () => {
  const a = videoFrag(0, true);
  const b = audioFrag(0);
  const units = splitFragments(cat(box('styp', u32(0)), a, b));
  assert.equal(units.length, 2);
  assert.deepEqual([...(units[0] ?? [])], [...a]);
  assert.deepEqual([...(units[1] ?? [])], [...b]);
});

// ─── Ensamblador ─────────────────────────────────────────────────────────────

function run(init: InitInfo, frags: Uint8Array[], opts = {}): { segs: AssembledSegment[]; asm: SegmentAssembler } {
  const asm = new SegmentAssembler(init, opts);
  const segs: AssembledSegment[] = [];
  frags.forEach((f, i) => segs.push(...asm.push(f, 1_000 + i)));
  segs.push(...asm.flush());
  return { segs, asm };
}

describe('SegmentAssembler: cortes', () => {
  const videoOnly = parseInit(makeInit({ audio: null }));

  test('corta en cada keyframe y cada segundo de vídeo', () => {
    const frags = Array.from({ length: 60 }, (_, i) => videoFrag(i, i === 0 || i === 46));
    const { segs } = run(videoOnly, frags);
    assert.deepEqual(
      segs.map((s) => [+s.duration.toFixed(3), s.startsOnKey, +s.mediaStart.toFixed(3)]),
      [
        [1, true, 0],
        [1, false, 1],
        [0.3, false, 2],
        [0.7, true, 2.3],
      ],
    );
  });

  test('descarta lo anterior al primer keyframe, audio incluido', () => {
    const init = parseInit(makeInit({ audio: { asc: [0x2c, 0x08] } })); // HE-AAC: sin alinear
    const lead = [videoFrag(0, false), audioFrag(0), videoFrag(1, false)];
    const rest = Array.from({ length: 10 }, (_, i) => videoFrag(i + 2, i === 0));
    const { segs } = run(init, [...lead, ...rest]);
    assert.equal(segs.length, 1);
    assert.equal(segs[0]?.startsOnKey, true);
    assert.equal(segs[0]?.mediaStart, (2 * V) / 90_000);
    assert.equal(segs[0]?.bytes.length, rest.reduce((n, f) => n + f.length, 0));
  });

  test('la duración sale solo de las muestras de vídeo', () => {
    const init = parseInit(makeInit({ audio: { asc: [0x2c, 0x08] } }));
    const frags = [videoFrag(0, true), audioFrag(0), audioFrag(1), videoFrag(1, false)];
    const { segs } = run(init, frags);
    assert.equal(segs[0]?.duration, (2 * V) / 90_000);
  });

  test('sin ningún keyframe arranca en modo de respaldo y corta cada segundo', () => {
    const frags = Array.from({ length: 70 }, (_, i) => videoFrag(i, false));
    const { segs, asm } = run(videoOnly, frags, { fallbackAfterSeconds: 1 });
    assert.equal(asm.fallback, true);
    // Se descartan los 19 primeros; el que cruza 1 s de vídeo descartado ya entra.
    assert.equal(segs[0]?.mediaStart, (19 * V) / 90_000);
    assert.deepEqual(segs.map((s) => +s.duration.toFixed(3)), [1, 1, 0.55]);
    assert.ok(segs.every((s) => !s.startsOnKey));
  });

  test('una fuente que marca todo como sincronía corta por duración, no por fotograma', () => {
    const frags = Array.from({ length: 45 }, (_, i) => videoFrag(i, true));
    const { segs } = run(videoOnly, frags);
    assert.deepEqual(segs.map((s) => +s.duration.toFixed(3)), [1, 1, 0.25]);
    assert.ok(segs.every((s) => s.startsOnKey));
  });
});

// ─── Audio al paso del vídeo ─────────────────────────────────────────────────

/** Vídeo a 20 fps con keyframe cada 50 fotogramas y audio que llega a `rate`× del tiempo real. */
function liveFeed(seconds: number, rate: (t: number) => number): Uint8Array[] {
  const frags: Uint8Array[] = [];
  let audioSent = 0;
  let audioDue = 0;
  for (let i = 0; i < seconds * 20; i++) {
    const t = i * 0.05;
    frags.push(videoFrag(i, i % 50 === 0));
    audioDue += 0.05 * (16_000 / A) * rate(t);
    while (audioSent < Math.floor(audioDue)) frags.push(audioFrag(audioSent++));
  }
  return frags;
}

function checkAudio(init: InitInfo, segs: AssembledSegment[]) {
  let audioEnd: number | null = null;
  let videoEnd = 0;
  let worstBehind = 0;
  let worstAhead = 0;
  for (const seg of segs) {
    for (const t of decode(seg, init)) {
      if (t.trackId === VIDEO) {
        videoEnd = ((t.baseDecodeTime ?? 0) + t.duration) / 90_000;
        continue;
      }
      const start = (t.baseDecodeTime ?? 0) / 16_000;
      if (audioEnd !== null) assert.ok(Math.abs(start - audioEnd) < 1e-9, `audio no contiguo en ${start} (esperado ${audioEnd})`);
      audioEnd = start + t.duration / 16_000;
    }
    if (audioEnd !== null) {
      worstBehind = Math.max(worstBehind, videoEnd - audioEnd);
      worstAhead = Math.max(worstAhead, audioEnd - videoEnd);
    }
  }
  return { audioEnd: audioEnd ?? 0, videoEnd, worstBehind, worstAhead };
}

describe('SegmentAssembler: audio alineado con el vídeo', () => {
  const init = parseInit(makeInit());

  test('el audio a mitad de velocidad se rellena con silencio y no se separa del vídeo', () => {
    const { segs, asm } = run(init, liveFeed(30, () => 0.5));
    const r = checkAudio(init, segs);
    assert.ok(r.worstBehind <= 0.5, `audio ${r.worstBehind.toFixed(2)} s por detrás`);
    assert.ok(r.worstAhead <= 0.5, `audio ${r.worstAhead.toFixed(2)} s por delante`);
    assert.ok(asm.silenceSeconds > 10, `solo ${asm.silenceSeconds.toFixed(1)} s de silencio`);
  });

  test('un corte total del audio se sigue rellenando y el audio que vuelve continúa tras el silencio', () => {
    const { segs, asm } = run(init, liveFeed(20, (t) => (t >= 3 && t < 12 ? 0 : 1)));
    const r = checkAudio(init, segs); // checkAudio exige audio contiguo
    assert.ok(r.worstBehind <= 0.5);
    assert.ok(asm.silenceSeconds > 8);
    assert.ok(Math.abs(r.videoEnd - r.audioEnd) <= 0.5);
  });

  test('el audio que se adelanta más de 0,5 s se descarta', () => {
    const { segs, asm } = run(init, liveFeed(10, () => 2));
    const r = checkAudio(init, segs);
    assert.ok(asm.droppedAudioSeconds > 5);
    assert.ok(r.worstAhead <= 0.5 + A / 16_000, `audio ${r.worstAhead.toFixed(2)} s por delante`);
  });

  test('con audio sin trama de silencio conocida no se toca el audio', () => {
    const he = parseInit(makeInit({ audio: { asc: [0x2c, 0x08] } })); // objectType 5 (HE-AAC)
    const asm = new SegmentAssembler(he);
    assert.equal(asm.audioUnaligned, true);
    const { segs } = run(he, liveFeed(3, () => 0.5));
    const audio = segs.flatMap((s) => decode(s, he)).filter((t) => t.trackId === AUDIO);
    assert.deepEqual(
      audio.map((t) => t.baseDecodeTime),
      audio.map((_, k) => k * A),
    );
  });

  test('el fragmento de silencio generado se lee bien', () => {
    const frame = u8(0x00, 0xc8, 0x00, 0x80, 0x23, 0x80);
    const f = buildSilentFragment(AUDIO, 16_000, 5, A, frame);
    const t = parseMoof(f, init)[0];
    assert.deepEqual(
      t && [t.trackId, t.baseDecodeTime, t.duration, t.samples, t.firstSync],
      [AUDIO, 16_000, 5 * A, 5, true],
    );
    // El data_offset del trun apunta justo al inicio de los datos del mdat.
    const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
    const moofSize = dv.getUint32(0);
    const dataOffset = dv.getInt32(moofSize - 4);
    assert.equal(dataOffset, moofSize + 8);
    assert.equal(new TextDecoder().decode(f.subarray(moofSize + 4, moofSize + 8)), 'mdat');
    assert.deepEqual([...f.subarray(dataOffset, dataOffset + frame.length)], [...frame]);
    assert.equal(f.length, dataOffset + 5 * frame.length);
  });
  /** Fin del vídeo y del audio de cada segmento, en segundos. */
  function segmentEnds(segs: AssembledSegment[]) {
    return segs.map((seg) => {
      let v = 0;
      let a: number | null = null;
      for (const t of decode(seg, init)) {
        if (t.trackId === VIDEO) v = ((t.baseDecodeTime ?? 0) + t.duration) / 90_000;
        else a = Math.max(a ?? 0, ((t.baseDecodeTime ?? 0) + t.duration) / 16_000);
      }
      return { v, a };
    });
  }

  /** Vídeo a 20 fps (keyframe cada 50) y audio a tiempo real que llega `shift` s antes (o después, si es negativo). */
  function shiftedFeed(seconds: number, shift: number): Uint8Array[] {
    const events: { at: number; frag: Uint8Array }[] = [];
    for (let i = 0; i < seconds * 20; i++) events.push({ at: i * 0.05, frag: videoFrag(i, i % 50 === 0) });
    for (let k = 0; k * (A / 16_000) < seconds; k++) {
      const at = k * (A / 16_000) - shift;
      // El audio no puede llegar antes que el primer keyframe (lo descartaría).
      if (at > 0) events.push({ at, frag: audioFrag(k) });
    }
    return events.sort((x, y) => x.at - y.at).map((e) => e.frag);
  }

  for (const [name, shift] of [['adelantado 0,25 s', 0.25], ['retrasado 0,25 s', -0.25]] as const) {
    test(`el audio de cada segmento acaba donde su vídeo (audio ${name})`, () => {
      const asm = new SegmentAssembler(init);
      const segs = shiftedFeed(10, shift).flatMap((f, i) => asm.push(f, i));
      assert.ok(segs.length >= 8, `${segs.length} segmentos`);
      for (const { v, a } of segmentEnds(segs)) {
        assert.ok(a !== null, 'cada segmento lleva audio');
        // Ni más de 0,1 s por detrás (hls.js lo daría por incompleto) ni más de una trama por delante.
        assert.ok(a >= v - 0.1 - 1e-9 && a <= v + A / 16_000 + 1e-9, `vídeo hasta ${v.toFixed(3)}, audio hasta ${a.toFixed(3)}`);
      }
      // Con el audio solo desplazado no hace falta inventar silencio más allá del arranque.
      assert.ok(asm.silenceSeconds < 0.5, `${asm.silenceSeconds} s de silencio`);
    });
  }

  test('un salto en los tiempos del vídeo se recoloca y la línea de tiempo sigue continua', () => {
    const asm = new SegmentAssembler(init);
    const frags: Uint8Array[] = [];
    for (let i = 0; i < 40; i++) frags.push(videoFrag(i, i % 50 === 0));
    // Hueco de 1 s (20 fotogramas perdidos) y luego un retroceso a cero.
    for (let i = 60; i < 100; i++) frags.push(videoFrag(i, i % 50 === 0));
    for (let i = 0; i < 40; i++) frags.push(videoFrag(i, i % 50 === 0));
    const segs = [...frags.flatMap((f, i) => asm.push(f, i)), ...asm.flush()];
    let next = 0;
    for (const seg of segs) {
      for (const t of decode(seg, init)) {
        if (t.trackId !== VIDEO) continue;
        assert.equal(t.baseDecodeTime, next, 'vídeo contiguo');
        next += t.duration;
      }
    }
    assert.equal(next, 120 * V);
    assert.equal(asm.videoJumps, 2);
  });
});

// ─── Sesiones contra un go2rtc simulado ──────────────────────────────────────

/**
 * go2rtc de mentira: cada lectura del playlist publica un segmento nuevo de
 * 0,5 s (10 fotogramas, keyframe cada 2 s, audio a tiempo real) y lista solo
 * los 2 últimos, como el de verdad. `alive = false` simula que caducó la sesión.
 */
class FakeGo2rtc {
  sid = '';
  sessions = 0;
  alive = true;
  /** Peticiones al master que fallan antes de dar playlist. */
  masterEmpty = 0;
  /** Respuestas 404 al init aunque ya haya segmentos. */
  initMisses = 0;
  /** Cambia los bytes del init en cada sesión nueva. */
  newInitPerSession = false;
  /** La cámara deja de mandar vídeo: la playlist no avanza. */
  paused = false;
  requests: string[] = [];
  private segs = new Map<number, Uint8Array>();
  private next = 0;
  private frame = 0;
  private audio = 0;

  fetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const id = url.searchParams.get('id');
    this.requests.push(path + url.search);
    const text = (body: string) => new Response(body, { status: 200 });
    const notFound = () => new Response('404 page not found', { status: 404 });

    if (path === '/api/stream.m3u8') {
      if (this.masterEmpty > 0) {
        this.masterEmpty--;
        return text('#EXTM3U\n');
      }
      this.sessions++;
      this.sid = `S${this.sessions}`;
      this.alive = true;
      this.segs.clear();
      this.frame = 0;
      this.audio = 0;
      return text(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS="avc1.640029,mp4a.40.2"\nhls/playlist.m3u8?id=${this.sid}\n`);
    }
    if (id !== this.sid || !this.alive) return notFound();
    if (path === '/api/hls/playlist.m3u8') {
      if (!this.paused) this.produce();
      const listed = [...this.segs.keys()].slice(-2);
      const lines = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:1', `#EXT-X-MEDIA-SEQUENCE:${listed[0] ?? 0}`, `#EXT-X-MAP:URI="init.mp4?id=${id}"`];
      for (const n of listed) lines.push('#EXTINF:0.500,', `segment.m4s?id=${id}&n=${n}`);
      return text(lines.join('\n'));
    }
    if (path === '/api/hls/init.mp4') {
      if (this.segs.size === 0 || this.initMisses > 0) {
        if (this.segs.size > 0) this.initMisses--;
        return notFound();
      }
      return new Response(this.init() as unknown as BodyInit, { status: 200 });
    }
    if (path === '/api/hls/segment.m4s') {
      const bytes = this.segs.get(Number(url.searchParams.get('n')));
      return bytes ? new Response(bytes as unknown as BodyInit, { status: 200 }) : notFound();
    }
    return notFound();
  };

  init(): Uint8Array {
    // Un timescale distinto por sesión cambia los bytes del init.
    return makeInit({ videoTs: this.newInitPerSession ? 90_000 + this.sessions : 90_000 });
  }

  private produce(): void {
    const parts: Uint8Array[] = [];
    for (let i = 0; i < 10; i++) {
      const f = this.frame++;
      parts.push(videoFrag(f, f % 40 === 0));
      const due = Math.floor(((f + 1) * 0.05 * 16_000) / A);
      while (this.audio < due) parts.push(audioFrag(this.audio++));
    }
    this.segs.set(this.next++, cat(...parts));
    while (this.segs.size > 4) this.segs.delete(this.segs.keys().next().value as number);
  }
}

const URLS = { init: (v: number) => `init?v=${v}`, segment: (n: number) => `seg?n=${n}` };

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function until(cond: () => boolean, ms = 2_000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condición no alcanzada a tiempo');
    await sleep(5);
  }
}

describe('HlsBufferRegistry y sesiones', () => {
  let registry: HlsBufferRegistry | null = null;
  const logs: HlsBufferLogEntry[] = [];
  afterEach(() => {
    registry?.stopAll('fin del test');
    registry = null;
    logs.length = 0;
  });

  function make(fake: FakeGo2rtc, over: Partial<HlsBufferConfig> = {}) {
    registry = new HlsBufferRegistry({
      go2rtcUrl: 'http://go2rtc:1984',
      fetch: fake.fetch,
      trace: () => {},
      log: (_id, e) => logs.push(e),
      pollMs: 5,
      lifecycleMs: 10,
      closeGraceMs: 80,
      closeIgnoreMs: 20,
      idleStopMs: 5_000,
      masterAttempts: 3,
      masterRetryMs: 5,
      fetchTimeoutMs: 1_000,
      ...over,
    });
    return registry;
  }

  test('arranca, publica una playlist válida y sirve init y segmentos', async () => {
    const fake = new FakeGo2rtc();
    fake.initMisses = 2;
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    assert.deepEqual(await s.waitReady(2_000), { ok: true });
    // El master no contesta hasta tener 1,5 s de vídeo: con uno solo, el reproductor arrancaba sin colchón.
    const first = (s.playlist(URLS) ?? '').split('\n').filter((l) => l.startsWith('#EXTINF:'));
    assert.ok(first.reduce((t, l) => t + Number.parseFloat(l.slice(8)), 0) >= 1.5, first.join(' '));
    assert.equal(s.streamInf, 'BANDWIDTH=192000,CODECS="avc1.640029,mp4a.40.2"');
    await until(() => s.stats().segments >= 10);

    const text = s.playlist(URLS) ?? '';
    const lines = text.trim().split('\n');
    assert.equal(lines[0], '#EXTM3U');
    assert.ok(lines.includes('#EXT-X-VERSION:6'));
    assert.ok(lines.includes('#EXT-X-TARGETDURATION:2'));
    assert.ok(lines.includes('#EXT-X-MAP:URI="init?v=1"'));
    const segUrls = lines.filter((l) => l.startsWith('seg?n='));
    assert.equal(segUrls.length, 8);
    const seqs = segUrls.map((l) => Number(l.slice(6)));
    assert.deepEqual(seqs, seqs.map((_, i) => (seqs[0] ?? 0) + i), 'sin huecos de secuencia');
    assert.ok(lines.includes(`#EXT-X-MEDIA-SEQUENCE:${seqs[0]}`));
    const dates = lines.filter((l) => l.startsWith('#EXT-X-PROGRAM-DATE-TIME:')).map((l) => Date.parse(l.slice(25)));
    assert.equal(dates.length, 8);
    assert.ok(dates.every((d, i) => i === 0 || d > (dates[i - 1] ?? 0)), 'las fechas solo crecen');
    const durs = lines.filter((l) => l.startsWith('#EXTINF:')).map((l) => Number.parseFloat(l.slice(8)));
    assert.ok(durs.every((d) => d > 0 && d <= 1.06), `duraciones ${durs.join(',')}`);

    // EXT-X-START cae en un segmento que empieza en keyframe, a ≥ 1,5 s del final.
    const offset = Number(/#EXT-X-START:TIME-OFFSET=-([\d.]+),PRECISE=YES/.exec(text)?.[1]);
    assert.ok(offset >= 1.5);
    let acc = 0;
    let startIdx = -1;
    for (let i = durs.length - 1; i >= 0; i--) {
      acc += durs[i] ?? 0;
      if (Math.abs(acc - offset) < 0.002) startIdx = i;
    }
    assert.ok(startIdx >= 0, 'el offset coincide con el inicio de un segmento');
    const startBytes = s.segment(seqs[startIdx] ?? -1);
    assert.ok(startBytes);
    const info = parseInit(fake.init());
    assert.equal(parseMoof(splitFragments(startBytes)[0] ?? new Uint8Array(), info)[0]?.firstSync, true);

    assert.deepEqual([...(s.init(1) ?? [])], [...fake.init()]);
    assert.equal(s.segment((seqs[0] ?? 0) - 100), null);
    assert.ok(s.stats().segments <= 12);
  });

  test('renueva la sesión de go2rtc cuando caduca y marca la discontinuidad', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    await until(() => s.stats().segments >= 4);
    fake.alive = false;
    await until(() => fake.sessions === 2 && s.stats().segments >= 8);
    const text = s.playlist(URLS) ?? '';
    assert.equal(s.renewals, 1);
    assert.ok(text.includes('#EXT-X-DISCONTINUITY\n') || /#EXT-X-DISCONTINUITY-SEQUENCE:1/.test(text));
    assert.equal(text.match(/#EXT-X-MAP/g)?.length, 1, 'mismo init → misma versión');
    assert.ok(logs.some((l) => l.stage === 'hls-seg' && l.level === 'info' && /renovada/.test(l.message)));
    // El arranque cae en el tramo nuevo, nunca en lo anterior a la renovación.
    const offset = Number(/#EXT-X-START:TIME-OFFSET=-([\d.]+)/.exec(text)?.[1]);
    const afterDisc = text.slice(text.lastIndexOf('#EXT-X-DISCONTINUITY\n'));
    const fresh = [...afterDisc.matchAll(/#EXTINF:([\d.]+)/g)].reduce((t, m) => t + Number(m[1]), 0);
    assert.ok(offset > 0 && offset <= fresh + 1e-6, `arranque a ${offset} s del final, tramo nuevo de ${fresh} s`);
  });

  test('con la cámara atascada el master no arranca con segmentos viejos', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake, { startStaleMs: 150, stallRenewMs: 60_000 });
    const s = reg.open('cam', 'stream');
    assert.deepEqual(await s.waitReady(2_000), { ok: true });
    fake.paused = true;
    await new Promise((r) => setTimeout(r, 250));
    assert.ok(s.playlist(URLS), 'la playlist se sigue sirviendo a quien ya está viendo');
    const stale = await s.waitReady(100);
    assert.equal(stale.ok, false);
    fake.paused = false;
    assert.deepEqual(await s.waitReady(2_000), { ok: true });
  });

  test('si el init cambia al renovar, publica una versión nueva', async () => {
    const fake = new FakeGo2rtc();
    fake.newInitPerSession = true;
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    await until(() => s.stats().segments >= 5);
    fake.alive = false;
    await until(() => fake.sessions === 2 && s.stats().segments >= 7);
    const text = s.playlist(URLS) ?? '';
    assert.ok(text.includes('#EXT-X-MAP:URI="init?v=1"') && text.includes('#EXT-X-MAP:URI="init?v=2"'));
    assert.ok(s.init(2));
  });

  test('al cerrar sin más visores para, suelta los segmentos y deja de pedir a go2rtc', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    reg.close('cam');
    await until(() => s.stopped, 1_000);
    assert.equal(reg.size, 0);
    assert.equal(reg.get('cam'), undefined);
    assert.deepEqual(
      { segments: s.stats().segments, bytes: s.stats().bytes, inits: s.stats().inits, pendingRaw: s.stats().pendingRaw },
      { segments: 0, bytes: 0, inits: 0, pendingRaw: 0 },
    );
    const before = fake.requests.length;
    await sleep(60);
    assert.equal(fake.requests.length, before, 'ninguna petición a go2rtc tras parar');
  });

  test('si otro visor sigue leyendo, el cierre no la para', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    s.requestClose();
    await sleep(30); // pasado closeIgnoreMs
    for (let i = 0; i < 10; i++) {
      s.playlist(URLS);
      await sleep(20);
    }
    assert.equal(s.stopped, false);
    assert.equal(reg.size, 1);
  });

  test('una apertura explícita anula un cierre pendiente', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    reg.close('cam');
    assert.equal(reg.open('cam', 'stream'), s);
    await sleep(120);
    assert.equal(s.stopped, false);
  });

  test('sin peticiones se para sola', async () => {
    const fake = new FakeGo2rtc();
    const reg = make(fake, { idleStopMs: 100 });
    const s = reg.open('cam', 'stream');
    await s.waitReady(2_000);
    await until(() => s.stopped, 1_000);
    assert.equal(s.stopReason, 'sin peticiones');
    assert.equal(reg.size, 0);
  });

  test('topes: sesiones (cae la más inactiva), segmentos y bytes', async () => {
    const reg = make(new FakeGo2rtc(), { maxSessions: 2, keepSegments: 5, maxBytes: 6_000 });
    const a = reg.open('a', 'sa');
    await sleep(15);
    const b = reg.open('b', 'sb');
    await sleep(15);
    b.touch();
    const c = reg.open('c', 'sc');
    assert.equal(a.stopped, true);
    assert.equal(a.stopReason, 'límite de sesiones');
    assert.equal(b.stopped, false);
    assert.equal(reg.size, 2);
    await c.waitReady(2_000);
    await sleep(150);
    assert.ok(c.stats().segments <= 5);
    assert.ok(c.stats().bytes <= 6_000 || c.stats().segments === 1);
  });

  test('si go2rtc no da imagen, waitReady falla con los motivos y la sesión desaparece', async () => {
    const fake = new FakeGo2rtc();
    fake.masterEmpty = 99;
    const reg = make(fake);
    const s = reg.open('cam', 'stream');
    const r = await s.waitReady(2_000);
    assert.equal(r.ok, false);
    assert.ok(!r.ok && r.reasons.some((x) => /sin playlist/.test(x)));
    assert.ok(!r.ok && !r.timedOut);
    assert.equal(reg.size, 0);
  });
});
