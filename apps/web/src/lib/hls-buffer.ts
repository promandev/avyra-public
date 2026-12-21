/**
 * Buffer HLS propio para el directo de las cámaras RTSP desde fuera de casa.
 *
 * El HLS de go2rtc 1.9 publica siempre 2 segmentos de "0,5 s" y avanza unos
 * 2,4 segmentos por segundo: la ventana cubre menos de 1 s de tiempo real. Con
 * 300 ms o más por petición (datos móviles + túnel de Cloudflare) el móvil no
 * llega a pedir los segmentos antes de que salgan de la lista, pierde vídeo y
 * hls.js acaba con la imagen congelada sin dar error.
 *
 * Aquí la app (en la misma red Docker que go2rtc) lee el HLS de go2rtc cada
 * 200 ms, reagrupa sus fragmentos en segmentos de ~1 s que empiezan en cada
 * keyframe y publica su propia playlist de ~8 s con horas reales
 * (`#EXT-X-PROGRAM-DATE-TIME`). Así un cliente lento tiene margen y el directo
 * queda a 2-3 s del tiempo real.
 *
 * Memoria: una sesión por cámara, como mucho 12 segmentos y 4 MB. Se para a los
 * ~4 s de que el modal avise de que se cierra (si nadie más la lee) y, como red
 * de seguridad, a los 20 s sin peticiones. Al parar aborta las descargas y suelta
 * todos los buffers; nada se escribe a disco.
 *
 * Este módulo no importa `env` ni `server-only`: recibe la URL de go2rtc y el
 * logger como parámetros, para poder probarlo con `node --test` y desde scripts.
 */

// ─── Lector de cajas fMP4 ───────────────────────────────────────────────────

export interface TrackInfo {
  id: number;
  timescale: number;
  /** `vide`, `soun`… (del `hdlr`). */
  handler: string;
  /** Valores por defecto del `trex` (mvex) para los fragmentos de esta pista. */
  defaultDuration: number;
  defaultFlags: number;
  /** Configuración AAC del `esds` (solo pistas `mp4a`). */
  aac?: AacConfig;
}

export interface AacConfig {
  /** Audio Object Type: 2 = AAC-LC. */
  objectType: number;
  sampleRate: number;
  channels: number;
}

export interface InitInfo {
  tracks: Map<number, TrackInfo>;
  videoTrackId: number | null;
}

/** Lo que interesa de cada `traf` de un `moof`. */
export interface TrafInfo {
  trackId: number;
  /** `tfdt` en unidades de la pista, o null si el fragmento no lo trae. */
  baseDecodeTime: number | null;
  /** Suma de las duraciones de sus muestras, en unidades de la pista. */
  duration: number;
  samples: number;
  /** La primera muestra es de sincronía (keyframe en vídeo). */
  firstSync: boolean;
  /** Dónde está el valor del `tfdt` dentro de los bytes leídos, para reescribirlo. */
  tfdtAt: number | null;
  tfdtVersion: number;
}

interface Box {
  type: string;
  start: number;
  body: number;
  end: number;
}

const SAMPLE_IS_NON_SYNC = 0x0001_0000;

function view(b: Uint8Array): DataView {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

function fourcc(dv: DataView, at: number): string {
  return String.fromCharCode(dv.getUint8(at), dv.getUint8(at + 1), dv.getUint8(at + 2), dv.getUint8(at + 3));
}

function readBoxes(b: Uint8Array, start: number, end: number): Box[] {
  const dv = view(b);
  const out: Box[] = [];
  let o = start;
  while (o + 8 <= end) {
    let size = dv.getUint32(o);
    const type = fourcc(dv, o + 4);
    let hdr = 8;
    if (size === 1) {
      if (o + 16 > end) break;
      size = Number(dv.getBigUint64(o + 8));
      hdr = 16;
    } else if (size === 0) {
      size = end - o;
    }
    // Caja truncada o basura: se para aquí en vez de leer fuera de rango.
    if (size < hdr || o + size > end) break;
    out.push({ type, start: o, body: o + hdr, end: o + size });
    o += size;
  }
  return out;
}

function child(b: Uint8Array, parent: Box, type: string): Box | undefined {
  return readBoxes(b, parent.body, parent.end).find((x) => x.type === type);
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Longitud de un descriptor MPEG-4 (hasta 4 bytes con bit de continuación). */
function descriptorLength(dv: DataView, at: number, end: number): { len: number; next: number } {
  let len = 0;
  let o = at;
  for (let i = 0; i < 4 && o < end; i++) {
    const byte = dv.getUint8(o++);
    len = (len << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { len, next: o };
}

/** AudioSpecificConfig del `esds` de una entrada `mp4a`, o undefined si no se entiende. */
function readAac(b: Uint8Array, stbl: Box): AacConfig | undefined {
  const dv = view(b);
  const stsd = child(b, stbl, 'stsd');
  if (!stsd) return undefined;
  // stsd: versión/flags (4) + número de entradas (4), y después las entradas como cajas.
  const mp4a = readBoxes(b, stsd.body + 8, stsd.end).find((x) => x.type === 'mp4a');
  if (!mp4a) return undefined;
  // SampleEntry (8) + AudioSampleEntry (20); la versión 1 de QuickTime añade 16 y la 2, 36.
  const version = dv.getUint16(mp4a.body + 8);
  const childrenAt = mp4a.body + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0);
  const esds = readBoxes(b, childrenAt, mp4a.end).find((x) => x.type === 'esds');
  if (!esds) return undefined;
  let o = esds.body + 4;
  const end = esds.end;
  while (o + 2 <= end) {
    const tag = dv.getUint8(o);
    const { len, next } = descriptorLength(dv, o + 1, end);
    if (tag === 0x03) {
      // ES_Descriptor: ES_ID (2) + flags (1) y campos opcionales según los flags.
      const flags = dv.getUint8(next + 2);
      o = next + 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x20 ? 2 : 0);
      if (flags & 0x40) o += 1 + dv.getUint8(o);
    } else if (tag === 0x04) {
      o = next + 13; // DecoderConfigDescriptor: objectTypeIndication … avgBitrate
    } else if (tag === 0x05) {
      if (len < 2 || next + 2 > end) return undefined;
      const asc = dv.getUint16(next);
      const objectType = asc >> 11;
      const rateIndex = (asc >> 7) & 0x0f;
      const channels = (asc >> 3) & 0x0f;
      const sampleRate = AAC_RATES[rateIndex];
      if (!sampleRate) return undefined;
      return { objectType, sampleRate, channels };
    } else {
      o = next + len;
    }
  }
  return undefined;
}

/** Pistas del segmento de inicialización (`moov`): id, timescale, tipo y defaults del `trex`. */
export function parseInit(b: Uint8Array): InitInfo {
  const dv = view(b);
  const moov = readBoxes(b, 0, b.length).find((x) => x.type === 'moov');
  if (!moov) throw new Error('init sin moov');
  const kids = readBoxes(b, moov.body, moov.end);
  const tracks = new Map<number, TrackInfo>();

  for (const trak of kids.filter((k) => k.type === 'trak')) {
    const tkhd = child(b, trak, 'tkhd');
    const mdia = child(b, trak, 'mdia');
    if (!tkhd || !mdia) continue;
    const id = dv.getUint32(tkhd.body + (dv.getUint8(tkhd.body) === 1 ? 20 : 12));
    const mdhd = child(b, mdia, 'mdhd');
    const hdlr = child(b, mdia, 'hdlr');
    if (!mdhd || !hdlr) continue;
    const timescale = dv.getUint32(mdhd.body + (dv.getUint8(mdhd.body) === 1 ? 20 : 12));
    const handler = fourcc(dv, hdlr.body + 8);
    const track: TrackInfo = { id, timescale, handler, defaultDuration: 0, defaultFlags: 0 };
    if (handler === 'soun') {
      const minf = child(b, mdia, 'minf');
      const stbl = minf && child(b, minf, 'stbl');
      const aac = stbl ? readAac(b, stbl) : undefined;
      if (aac) track.aac = aac;
    }
    tracks.set(id, track);
  }

  const mvex = kids.find((k) => k.type === 'mvex');
  if (mvex) {
    for (const trex of readBoxes(b, mvex.body, mvex.end).filter((k) => k.type === 'trex')) {
      const p = trex.body + 4;
      const track = tracks.get(dv.getUint32(p));
      if (track) {
        track.defaultDuration = dv.getUint32(p + 8);
        track.defaultFlags = dv.getUint32(p + 16);
      }
    }
  }

  let videoTrackId: number | null = null;
  for (const t of tracks.values()) {
    if (t.handler === 'vide' && t.timescale > 0) {
      videoTrackId = t.id;
      break;
    }
  }
  return { tracks, videoTrackId };
}

/**
 * Lee un `moof` (al principio de `b`): por cada `traf`, pista, `tfdt`,
 * duración total y si la primera muestra es de sincronía.
 *
 * De dónde sale el flag de sincronía, por orden: flags por muestra del `trun`,
 * si no `first_sample_flags`, si no el default del `tfhd`, si no el del `trex`.
 *
 * go2rtc 1.9.14 (comprobado el 2026-12-21 con segmentos reales de la cámara de
 * la habitación): cada `moof` lleva un único `traf` con una sola muestra. El
 * `tfhd` tiene flags 0x020038 (default-base-is-moof + duración, tamaño y flags
 * por defecto) y el `trun` solo 0x000001 (data offset): ni flags por muestra
 * ni `first_sample_flags`, y el `trex` está a cero. Así que el keyframe se marca
 * SOLO en el `default_sample_flags` del `tfhd`: 0x02000000 en keyframes
 * (depends_on=2, sin el bit non-sync) y 0x01010000 en el resto; el audio AAC
 * va siempre a 0x02000000. Los keyframes caían cada 2,3-3 s (0, 2,26 y 5,33 s)
 * y eran las muestras de ~16,5 KB frente a 2-3 KB de las demás.
 */
export function parseMoof(b: Uint8Array, init: InitInfo): TrafInfo[] {
  const dv = view(b);
  const moof = readBoxes(b, 0, b.length).find((x) => x.type === 'moof');
  if (!moof) throw new Error('fragmento sin moof');
  const out: TrafInfo[] = [];

  for (const traf of readBoxes(b, moof.body, moof.end).filter((k) => k.type === 'traf')) {
    const kids = readBoxes(b, traf.body, traf.end);
    const tfhd = kids.find((k) => k.type === 'tfhd');
    if (!tfhd) continue;
    const tf = dv.getUint32(tfhd.body) & 0xff_ffff;
    const trackId = dv.getUint32(tfhd.body + 4);
    const track = init.tracks.get(trackId);
    let p = tfhd.body + 8;
    if (tf & 0x01) p += 8; // base_data_offset
    if (tf & 0x02) p += 4; // sample_description_index
    let defDuration = track?.defaultDuration ?? 0;
    let defFlags = track?.defaultFlags ?? 0;
    if (tf & 0x08) {
      defDuration = dv.getUint32(p);
      p += 4;
    }
    if (tf & 0x10) p += 4; // default_sample_size
    if (tf & 0x20) defFlags = dv.getUint32(p);

    const tfdt = kids.find((k) => k.type === 'tfdt');
    let baseDecodeTime: number | null = null;
    let tfdtVersion = 0;
    if (tfdt) {
      tfdtVersion = dv.getUint8(tfdt.body);
      baseDecodeTime = tfdtVersion === 1 ? Number(dv.getBigUint64(tfdt.body + 4)) : dv.getUint32(tfdt.body + 4);
    }

    let duration = 0;
    let samples = 0;
    let firstFlags: number | null = null;
    for (const trun of kids.filter((k) => k.type === 'trun')) {
      const rf = dv.getUint32(trun.body) & 0xff_ffff;
      const count = dv.getUint32(trun.body + 4);
      let q = trun.body + 8;
      if (rf & 0x001) q += 4; // data_offset
      let trunFirst: number | null = null;
      if (rf & 0x004) {
        trunFirst = dv.getUint32(q);
        q += 4;
      }
      const perSample = ((rf & 0x100 ? 4 : 0) + (rf & 0x200 ? 4 : 0) + (rf & 0x400 ? 4 : 0) + (rf & 0x800 ? 4 : 0));
      if (q + perSample * count > trun.end) throw new Error('trun truncado');
      for (let i = 0; i < count; i++) {
        let d = defDuration;
        if (rf & 0x100) {
          d = dv.getUint32(q);
          q += 4;
        }
        if (rf & 0x200) q += 4;
        let f: number | null = null;
        if (rf & 0x400) {
          f = dv.getUint32(q);
          q += 4;
        }
        if (rf & 0x800) q += 4;
        if (samples === 0) firstFlags = f ?? (i === 0 ? trunFirst : null) ?? defFlags;
        duration += d;
        samples++;
      }
    }
    out.push({
      trackId,
      baseDecodeTime,
      duration,
      samples,
      firstSync: samples > 0 && ((firstFlags ?? defFlags) & SAMPLE_IS_NON_SYNC) === 0,
      tfdtAt: tfdt ? tfdt.body + 4 : null,
      tfdtVersion,
    });
  }
  return out;
}

/**
 * Parte un segmento de go2rtc en unidades `moof`+`mdat`. Lo que haya antes del
 * primer `moof` (p. ej. `styp`) se descarta; lo que vaya entre un `moof` y el
 * siguiente viaja con el primero. Los `trun` usan offsets relativos a su propio
 * `moof`, así que cada unidad sigue siendo válida tal cual.
 */
export function splitFragments(b: Uint8Array): Uint8Array[] {
  const boxes = readBoxes(b, 0, b.length);
  const out: Uint8Array[] = [];
  let start = -1;
  for (const x of boxes) {
    if (x.type !== 'moof') continue;
    if (start >= 0) out.push(b.subarray(start, x.start));
    start = x.start;
  }
  const last = boxes[boxes.length - 1];
  if (start >= 0 && last) out.push(b.subarray(start, last.end));
  return out;
}

function concat(parts: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ─── Silencio AAC ───────────────────────────────────────────────────────────

/**
 * Trama AAC-LC en silencio para 1 o 2 canales: las mismas que usa hls.js para
 * tapar huecos de audio en MPEG-TS (`AAC.getSilentFrame`). Para otras
 * configuraciones no hay trama conocida y no se rellena.
 */
export function silentAacFrame(aac: AacConfig | undefined): Uint8Array | null {
  if (!aac || aac.objectType !== 2) return null;
  if (aac.channels === 1) return Uint8Array.of(0x00, 0xc8, 0x00, 0x80, 0x23, 0x80);
  if (aac.channels === 2) return Uint8Array.of(0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80);
  return null;
}

/**
 * Fragmento `moof`+`mdat` con `frames` tramas iguales: `tfhd` con duración,
 * tamaño y flags por defecto (base en el propio `moof`), `tfdt` versión 1 y un
 * `trun` que solo lleva el número de muestras y el offset de datos.
 */
export function buildSilentFragment(
  trackId: number,
  baseDecodeTime: number,
  frames: number,
  frameDuration: number,
  frame: Uint8Array,
): Uint8Array {
  const moofSize = 8 + 16 + (8 + 28 + 20 + 20);
  const mdatSize = 8 + frames * frame.length;
  const out = new Uint8Array(moofSize + mdatSize);
  const dv = view(out);
  let o = 0;
  const box = (size: number, type: string) => {
    dv.setUint32(o, size);
    for (let i = 0; i < 4; i++) dv.setUint8(o + 4 + i, type.charCodeAt(i));
    o += 8;
  };
  box(moofSize, 'moof');
  box(16, 'mfhd');
  dv.setUint32(o, 0);
  dv.setUint32(o + 4, 1); // sequence_number
  o += 8;
  box(76, 'traf');
  box(28, 'tfhd');
  dv.setUint32(o, 0x02_0038); // default-base-is-moof + duración, tamaño y flags por defecto
  dv.setUint32(o + 4, trackId);
  dv.setUint32(o + 8, frameDuration);
  dv.setUint32(o + 12, frame.length);
  dv.setUint32(o + 16, 0x0200_0000); // sincronía, como el AAC de go2rtc
  o += 20;
  box(20, 'tfdt');
  dv.setUint32(o, 0x0100_0000); // versión 1
  dv.setBigUint64(o + 4, BigInt(baseDecodeTime));
  o += 12;
  box(20, 'trun');
  dv.setUint32(o, 0x00_0001); // data offset
  dv.setUint32(o + 4, frames);
  dv.setInt32(o + 8, moofSize + 8);
  o += 12;
  box(mdatSize, 'mdat');
  for (let i = 0; i < frames; i++) {
    out.set(frame, o);
    o += frame.length;
  }
  return out;
}

/** Reescribe el `tfdt` de un fragmento en sitio. Devuelve false si no cabe (versión 0 y valor > 32 bits). */
function writeTfdt(frag: Uint8Array, traf: TrafInfo, value: number): boolean {
  if (traf.tfdtAt === null) return false;
  const dv = view(frag);
  if (traf.tfdtVersion === 1) {
    dv.setBigUint64(traf.tfdtAt, BigInt(value));
    return true;
  }
  if (value > 0xffff_ffff) return false;
  dv.setUint32(traf.tfdtAt, value);
  return true;
}

// ─── Ensamblador de segmentos ───────────────────────────────────────────────

export interface AssembledSegment {
  /** Copia propia (no retiene el buffer de go2rtc del que salió). */
  bytes: Uint8Array;
  /** Segundos, de las duraciones de sus muestras de vídeo. */
  duration: number;
  startsOnKey: boolean;
  /** Tiempo de decodificación de su primera muestra de vídeo, en segundos. */
  mediaStart: number;
  /** Hora (ms) a la que llegó de go2rtc su primer fragmento. */
  arrivedAt: number;
}

export interface AssemblerOptions {
  /** Con esto de vídeo acumulado, el siguiente fragmento de vídeo abre segmento. */
  maxSegmentSeconds?: number;
  /** Si no aparece ningún keyframe en este tiempo de vídeo, se arranca igual (modo de respaldo). */
  fallbackAfterSeconds?: number;
  /** El audio que acaba más de esto por detrás del vídeo se rellena con silencio. */
  audioFillSeconds?: number;
  /** El relleno llega hasta esto antes del vídeo. */
  audioFillMarginSeconds?: number;
  /** El audio que acabaría más de esto por delante del vídeo se descarta. */
  audioDropSeconds?: number;
  /**
   * Un segmento cortado cuyo audio aún no llega a esto del final de su vídeo
   * espera al audio que falta (ver `beginClosing`).
   */
  audioTailToleranceSeconds?: number;
  /** Lo que espera como mucho, en vídeo del segmento siguiente; luego rellena con silencio. */
  audioTailWaitSeconds?: number;
}

/** Segmento cortado que espera a que su audio alcance el final de su vídeo. */
interface ClosingSegment {
  parts: Uint8Array[];
  bytes: number;
  video: number;
  start: number;
  key: boolean;
  arrived: number;
  /** Fin de su vídeo, en unidades de audio. */
  videoEndAudio: number;
}

/**
 * Reagrupa los fragmentos (una muestra cada uno en go2rtc) en segmentos:
 * descarta todo hasta el primer keyframe de vídeo y abre segmento nuevo en cada
 * keyframe y cada vez que el abierto ya tiene ≥ 1 s de vídeo. El audio va en el
 * segmento abierto en el orden en que llega.
 *
 * Un keyframe solo corta si el fragmento de vídeo anterior no lo era: si una
 * fuente marcase TODAS las muestras como sincronía (sin flags, p. ej.), se
 * cortaría por duración en vez de hacer un segmento por fotograma.
 *
 * Audio al paso del vídeo: el AAC de las cámaras llega a go2rtc a 0,4-0,6× del
 * tiempo real y go2rtc le pone tiempos seguidos, así que la pista de audio se
 * queda cada vez más atrás (34 s a los 90 s). hls.js mete audio y vídeo en un
 * único SourceBuffer y el navegador solo reproduce hasta donde llegan los dos:
 * la imagen se congela. Por eso el ensamblador lleva su propia línea de tiempo
 * de audio: reescribe el `tfdt` de cada fragmento de audio para que siga a
 * continuación, mete silencio cuando el audio se queda más de 0,35 s por
 * detrás del vídeo y descarta el que se adelantaría más de 0,5 s.
 */
export class SegmentAssembler {
  /** Se activa si se arrancó sin haber visto ningún keyframe. */
  fallback = false;
  /** Fin (s) de la última muestra de vídeo recibida. */
  lastVideoEnd: number | null = null;
  /** La pista de audio no tiene trama de silencio conocida: no se alinea. */
  readonly audioUnaligned: boolean;
  /** Segundos de silencio insertados y de audio descartado (diagnóstico). */
  silenceSeconds = 0;
  droppedAudioSeconds = 0;
  /** Saltos en los tiempos del vídeo de go2rtc que se han recolocado, y cuánto sumaban. */
  videoJumps = 0;
  videoJumpSeconds = 0;
  /** Lo que se suma a los tiempos de vídeo de go2rtc tras recolocar un salto. */
  private videoShift = 0;

  private readonly init: InitInfo;
  private readonly videoTrackId: number;
  private readonly timescale: number;
  private readonly maxUnits: number;
  private readonly fallbackUnits: number;

  private readonly audioTrack: TrackInfo | null;
  private readonly silentFrame: Uint8Array | null;
  private readonly audioFrameDuration: number;
  private readonly audioFill: number;
  private readonly audioMargin: number;
  private readonly audioDrop: number;
  private readonly audioTailTolerance: number;
  private readonly audioTailWaitUnits: number;
  /** Fin de la línea de tiempo de audio propia, en unidades de la pista de audio. */
  private audioEnd: number | null = null;

  private started = false;
  private droppedVideo = 0;
  private prevVideoSync = false;
  private nextVideoDts: number | null = null;

  private parts: Uint8Array[] = [];
  /** Inicio de cada parte de audio (unidades de audio); null en las de vídeo. */
  private partAudio: (number | null)[] = [];
  private partsBytes = 0;
  private openVideo = 0;
  private openStart = 0;
  private openKey = false;
  private openArrived = 0;
  private closing: ClosingSegment | null = null;

  constructor(init: InitInfo, opts: AssemblerOptions = {}) {
    if (init.videoTrackId === null) throw new Error('sin pista de vídeo');
    const track = init.tracks.get(init.videoTrackId);
    if (!track) throw new Error('sin pista de vídeo');
    this.init = init;
    this.videoTrackId = track.id;
    this.timescale = track.timescale;
    this.maxUnits = (opts.maxSegmentSeconds ?? 1) * track.timescale;
    this.fallbackUnits = (opts.fallbackAfterSeconds ?? 5) * track.timescale;

    let audio: TrackInfo | null = null;
    for (const t of init.tracks.values()) {
      if (t.handler === 'soun' && t.timescale > 0) {
        audio = t;
        break;
      }
    }
    this.audioTrack = audio;
    this.silentFrame = audio ? silentAacFrame(audio.aac) : null;
    this.audioUnaligned = audio !== null && this.silentFrame === null;
    const ats = audio?.timescale ?? 1;
    this.audioFrameDuration = audio?.aac ? Math.round((1024 * ats) / audio.aac.sampleRate) : 0;
    this.audioFill = (opts.audioFillSeconds ?? 0.35) * ats;
    this.audioMargin = (opts.audioFillMarginSeconds ?? 0.1) * ats;
    this.audioDrop = (opts.audioDropSeconds ?? 0.5) * ats;
    this.audioTailTolerance = (opts.audioTailToleranceSeconds ?? 0.1) * ats;
    this.audioTailWaitUnits = (opts.audioTailWaitSeconds ?? 0.4) * track.timescale;
  }

  /** Bytes pendientes (segmento abierto y el que espera a su audio). */
  get pendingBytes(): number {
    return this.partsBytes + (this.closing?.bytes ?? 0);
  }

  /** Añade una unidad `moof`+`mdat`; devuelve los segmentos que se cierran. */
  push(frag: Uint8Array, arrivedAt: number): AssembledSegment[] {
    const trafs = parseMoof(frag, this.init);
    const video = trafs.find((t) => t.trackId === this.videoTrackId);
    const out: AssembledSegment[] = [];

    if (!video) {
      // Audio (u otra pista): va con el segmento abierto; antes del primer keyframe, fuera.
      if (!this.started || this.parts.length === 0) return out;
      const audio = this.audioTrack && trafs.find((t) => t.trackId === this.audioTrack?.id);
      if (!audio) {
        this.append(frag);
        return out;
      }
      const start = this.aligning ? this.placeAudio(frag, audio) : audio.baseDecodeTime;
      if (start === false) return out;
      this.appendAudio(frag, start);
      const done = this.tryFinishClosing();
      if (done) out.push(done);
      return out;
    }

    // Un hueco de más de dos fotogramas (o un retroceso) en los tiempos del
    // vídeo hace que el navegador descarte todo hasta el siguiente keyframe (hasta
    // 3 s de imagen quieta) y que hls.js pida el segmento en bucle. Se recoloca
    // justo tras el fotograma anterior, y lo que sigue con el mismo desplazamiento:
    // la imagen salta, pero no se para.
    let dts = video.baseDecodeTime !== null ? video.baseDecodeTime + this.videoShift : (this.nextVideoDts ?? 0);
    const expected = this.nextVideoDts;
    if (expected !== null && video.baseDecodeTime !== null) {
      const frame = video.samples > 0 ? video.duration / video.samples : 0;
      const diff = dts - expected;
      if (frame > 0 && (diff > 1.5 * frame || diff < -0.5 * frame)) {
        this.videoShift -= diff;
        dts = expected;
        this.videoJumps++;
        this.videoJumpSeconds += diff / this.timescale;
      }
    }
    if (video.baseDecodeTime !== null && dts !== video.baseDecodeTime) writeTfdt(frag, video, dts);
    this.nextVideoDts = dts + video.duration;
    this.lastVideoEnd = this.nextVideoDts / this.timescale;
    const keyCut = video.firstSync && !this.prevVideoSync;
    this.prevVideoSync = video.firstSync;

    if (!this.started) {
      if (video.firstSync) {
        this.started = true;
      } else {
        this.droppedVideo += video.duration;
        if (this.droppedVideo < this.fallbackUnits) return out;
        this.started = true;
        this.fallback = true;
      }
    } else if (this.openVideo > 0) {
      // El segmento anterior ya esperó bastante a su audio: se completa con silencio.
      if (this.closing && this.openVideo >= this.audioTailWaitUnits) out.push(this.finishClosing(true));
      // El silencio que falte hasta este fotograma va en el segmento que cubre ese tiempo.
      this.fillAudio(dts);
      if (keyCut || this.openVideo >= this.maxUnits) {
        if (this.closing) out.push(this.finishClosing(true));
        this.beginClosing();
        const done = this.tryFinishClosing();
        if (done) out.push(done);
      }
    }

    if (this.openVideo === 0) {
      this.openStart = dts;
      this.openKey = video.firstSync;
      this.openArrived = arrivedAt;
    }
    // El audio arranca a la vez que el primer fotograma que se publica.
    if (this.aligning && this.audioEnd === null) this.audioEnd = this.toAudio(dts);
    this.append(frag);
    this.openVideo += video.duration;
    return out;
  }

  /** Cierra el segmento abierto (renovación de la sesión de go2rtc). */
  flush(): AssembledSegment[] {
    const out: AssembledSegment[] = [];
    if (this.closing) out.push(this.finishClosing(false));
    // Todo el audio va con su vídeo: la sesión nueva de go2rtc empieza otra línea de tiempo.
    if (this.parts.length > 0 && this.openVideo > 0) {
      out.push({
        bytes: concat(this.parts, this.partsBytes),
        duration: this.openVideo / this.timescale,
        startsOnKey: this.openKey,
        mediaStart: this.openStart / this.timescale,
        arrivedAt: this.openArrived,
      });
    }
    this.parts = [];
    this.partAudio = [];
    this.partsBytes = 0;
    this.openVideo = 0;
    return out;
  }

  private get aligning(): boolean {
    return this.audioTrack !== null && this.silentFrame !== null && this.audioFrameDuration > 0;
  }

  /** Tiempo de vídeo (unidades de vídeo) → unidades de audio. */
  private toAudio(videoUnits: number): number {
    return Math.round((videoUnits * (this.audioTrack?.timescale ?? 1)) / this.timescale);
  }

  /**
   * Coloca un fragmento de audio justo a continuación del audio anterior
   * (reescribiendo su `tfdt`) y devuelve dónde empieza. Devuelve false si hay
   * que descartarlo porque dejaría el audio demasiado por delante del vídeo.
   */
  private placeAudio(frag: Uint8Array, audio: TrafInfo): number | null | false {
    if (this.audioEnd === null || this.nextVideoDts === null) return audio.baseDecodeTime;
    const videoEnd = this.toAudio(this.nextVideoDts);
    if (this.audioEnd + audio.duration > videoEnd + this.audioDrop) {
      this.droppedAudioSeconds += audio.duration / (this.audioTrack?.timescale ?? 1);
      return false;
    }
    if (audio.baseDecodeTime !== this.audioEnd && !writeTfdt(frag, audio, this.audioEnd)) return audio.baseDecodeTime;
    const start = this.audioEnd;
    this.audioEnd += audio.duration;
    return start;
  }

  /** Si el audio acaba más de `audioFill` antes de `videoDts`, mete silencio hasta casi alcanzarlo. */
  private fillAudio(videoDts: number): void {
    const track = this.audioTrack;
    const frame = this.silentFrame;
    if (!track || !frame || this.audioEnd === null || this.audioFrameDuration <= 0) return;
    const target = this.toAudio(videoDts);
    if (target - this.audioEnd <= this.audioFill) return;
    const frames = Math.floor((target - this.audioMargin - this.audioEnd) / this.audioFrameDuration);
    if (frames <= 0) return;
    this.appendSilence(frames);
  }

  /** Mete `frames` tramas de silencio a partir del final del audio. */
  private appendSilence(frames: number): void {
    const track = this.audioTrack;
    const frame = this.silentFrame;
    if (!track || !frame || this.audioEnd === null || frames <= 0) return;
    this.appendAudio(buildSilentFragment(track.id, this.audioEnd, frames, this.audioFrameDuration, frame), this.audioEnd);
    this.audioEnd += frames * this.audioFrameDuration;
    this.silenceSeconds += (frames * this.audioFrameDuration) / track.timescale;
  }

  /** El audio va con el segmento cuyo vídeo cubre su inicio. */
  private appendAudio(frag: Uint8Array, start: number | null): void {
    const closing = this.closing;
    if (closing && start !== null && start < closing.videoEndAudio) {
      closing.parts.push(frag);
      closing.bytes += frag.length;
      return;
    }
    this.append(frag, start);
  }

  private append(frag: Uint8Array, audioStart: number | null = null): void {
    this.parts.push(frag);
    this.partAudio.push(audioStart);
    this.partsBytes += frag.length;
  }

  /**
   * Corta el segmento abierto. Su audio tiene que acabar donde acaba su vídeo,
   * con una trama de margen, por dos motivos que vimos en el laboratorio:
   * - Si el último segmento cargado lleva audio más allá de su vídeo, Chrome
   *   sigue reproduciendo con el audio y deja la imagen quieta hasta 3 s (el
   *   tiempo avanzaba sin fotogramas y luego los descartaba por tardíos). Por
   *   eso el audio que empieza donde acaba el vídeo pasa al segmento siguiente.
   * - Si su audio acaba más de 0,2 s antes que su vídeo, hls.js da el segmento
   *   por incompleto y lo vuelve a pedir en bucle o deja de pedir los
   *   siguientes. Por eso, si el audio de ese tramo aún no ha llegado, el
   *   segmento espera (como mucho `audioTailWait` de vídeo nuevo) y, si no
   *   llega, se completa con silencio.
   */
  private beginClosing(): void {
    const videoEndAudio = this.audioTrack ? this.toAudio(this.openStart + this.openVideo) : 0;
    const keep: Uint8Array[] = [];
    let keepBytes = 0;
    const carried: Uint8Array[] = [];
    const carriedStarts: (number | null)[] = [];
    let carriedBytes = 0;
    this.parts.forEach((part, i) => {
      const start = this.partAudio[i] ?? null;
      if (this.audioTrack && start !== null && start >= videoEndAudio) {
        carried.push(part);
        carriedStarts.push(start);
        carriedBytes += part.length;
      } else {
        keep.push(part);
        keepBytes += part.length;
      }
    });
    this.closing = {
      parts: keep,
      bytes: keepBytes,
      video: this.openVideo,
      start: this.openStart,
      key: this.openKey,
      arrived: this.openArrived,
      videoEndAudio,
    };
    this.parts = carried;
    this.partAudio = carriedStarts;
    this.partsBytes = carriedBytes;
    this.openVideo = 0;
  }

  /** Publica el segmento cortado si su audio ya llega al final de su vídeo. */
  private tryFinishClosing(): AssembledSegment | null {
    const closing = this.closing;
    if (!closing) return null;
    if (this.aligning && this.audioEnd !== null && this.audioEnd < closing.videoEndAudio - this.audioTailTolerance) {
      return null;
    }
    return this.finishClosing(false);
  }

  /** Publica el segmento cortado; con `fill`, completa antes su audio con silencio. */
  private finishClosing(fill: boolean): AssembledSegment {
    const closing = this.closing as ClosingSegment;
    if (fill && this.aligning && this.audioEnd !== null && this.audioEnd < closing.videoEndAudio) {
      this.appendSilence(Math.floor((closing.videoEndAudio - this.audioEnd) / this.audioFrameDuration));
    }
    this.closing = null;
    return {
      bytes: concat(closing.parts, closing.bytes),
      duration: closing.video / this.timescale,
      startsOnKey: closing.key,
      mediaStart: closing.start / this.timescale,
      arrivedAt: closing.arrived,
    };
  }
}

// ─── Sesiones ───────────────────────────────────────────────────────────────

export type HlsBufferLogLevel = 'info' | 'warn' | 'error';

export interface HlsBufferLogEntry {
  level: HlsBufferLogLevel;
  /** Fase del registro de fallos (`hls-master`, `hls-seg`). */
  stage: string;
  message: string;
  httpStatus?: number;
  detail?: Record<string, unknown>;
}

export interface HlsBufferConfig {
  /** Base de la API de go2rtc, p. ej. `http://go2rtc:1984`. */
  go2rtcUrl: string;
  /** Registro de fallos (en la app, `logCameraEvent`). */
  log?: (cameraId: string, entry: HlsBufferLogEntry) => void;
  /** Línea de traza para el log del contenedor (por defecto `console.log`). */
  trace?: (line: string) => void;
  fetch?: typeof fetch;
  now?: () => number;
  pollMs?: number;
  idleStopMs?: number;
  closeGraceMs?: number;
  /** Lecturas que llegan tan pronto tras el aviso de cierre son del propio visor que se va. */
  closeIgnoreMs?: number;
  lifecycleMs?: number;
  masterAttempts?: number;
  masterRetryMs?: number;
  fetchTimeoutMs?: number;
  /** Sin segmentos nuevos de go2rtc durante este tiempo → se renueva su sesión. */
  stallRenewMs?: number;
  maxSessions?: number;
  keepSegments?: number;
  listSegments?: number;
  maxBytes?: number;
  maxSegmentSeconds?: number;
  fallbackAfterSeconds?: number;
  /**
   * Vídeo reciente que hace falta para contestar un master (y distancia mínima
   * al final de EXT-X-START).
   */
  startMinSeconds?: number;
  /** Sin segmentos nuevos en este tiempo, el buffer no vale para arrancar (go2rtc renovando o atascado). */
  startStaleMs?: number;
}

type ResolvedConfig = Required<Omit<HlsBufferConfig, 'log'>> & Pick<HlsBufferConfig, 'log'>;

const DEFAULTS = {
  pollMs: 200,
  idleStopMs: 20_000,
  closeGraceMs: 4_000,
  closeIgnoreMs: 1_000,
  lifecycleMs: 500,
  masterAttempts: 14,
  masterRetryMs: 1_000,
  fetchTimeoutMs: 10_000,
  stallRenewMs: 10_000,
  maxSessions: 8,
  keepSegments: 12,
  listSegments: 8,
  maxBytes: 4 * 1024 * 1024,
  maxSegmentSeconds: 1,
  fallbackAfterSeconds: 5,
  startMinSeconds: 1.5,
  startStaleMs: 5_000,
} as const;

export type ReadyResult =
  | { ok: true }
  | { ok: false; reasons: string[]; elapsedMs: number; timedOut: boolean };

export interface PlaylistUrls {
  init(version: number): string;
  segment(seq: number): string;
}

interface StoredSegment {
  seq: number;
  bytes: Uint8Array;
  duration: number;
  startsOnKey: boolean;
  pdt: number;
  initVersion: number;
  discontinuity: boolean;
  /** Número de discontinuidad (acumulado) del segmento. */
  cc: number;
}

const MAX_PENDING_RAW = 20;
const OFFSET_SAMPLES = 60;
const MAX_FETCH_ERRORS = 10;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Suelta el cuerpo de una respuesta que no se va a leer (libera el socket). */
async function discard(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // ya consumido o cerrado
  }
}

function errText(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'tiempo agotado';
    return err.message.slice(0, 120);
  }
  return String(err).slice(0, 120);
}

/** Resuelve una ref relativa de go2rtc: base '/api/hls/playlist.m3u8' + 'segment.m4s?id=X' → '/api/hls/segment.m4s?id=X'. */
function resolveUpstream(basePath: string, ref: string): string {
  const u = new URL(ref, `http://x${basePath}`);
  return u.pathname + u.search;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class HlsBufferSession {
  readonly cameraId: string;
  readonly streamId: string;
  /** Atributos de `#EXT-X-STREAM-INF` del master de go2rtc (BANDWIDTH, CODECS). */
  streamInf = 'BANDWIDTH=2000000';
  stopped = false;
  stopReason: string | null = null;
  renewals = 0;

  private readonly cfg: ResolvedConfig;
  private readonly registry: HlsBufferRegistry;
  private readonly ctrl = new AbortController();
  private readonly startedAt: number;
  private lifecycleTimer: ReturnType<typeof setInterval> | null = null;

  private lastActivity: number;
  private closeAt: number | null = null;
  private waiters: ((r: ReadyResult) => void)[] = [];
  private reasons: string[] = [];

  // Sesión de go2rtc en curso.
  private playlistPath: string | null = null;
  private lastN = -1;
  private upstreamInit: Uint8Array | null = null;
  private initPath: string | null = null;
  private pendingRaw: { bytes: Uint8Array; at: number }[] = [];
  private assembler: SegmentAssembler | null = null;
  private lastNewSegmentAt = 0;
  private fetchErrors = 0;
  private discontinuityPending = false;
  private fallbackLogged = false;
  private audioLogged = false;
  private silenceSeconds = 0;
  private offsets: number[] = [];
  private seenVideoJumps = 0;

  // Lo que se sirve.
  private segments: StoredSegment[] = [];
  private bytes = 0;
  private inits = new Map<number, Uint8Array>();
  private initVersion = 0;
  private nextSeq = 0;
  private cc = 0;
  private targetDuration = 2;
  private lastPdt = 0;
  /** Segundos de vídeo publicados desde la última discontinuidad, y hora del último segmento. */
  private periodSeconds = 0;
  private lastPublishAt = 0;

  constructor(registry: HlsBufferRegistry, cfg: ResolvedConfig, cameraId: string, streamId: string) {
    this.registry = registry;
    this.cfg = cfg;
    this.cameraId = cameraId;
    this.streamId = streamId;
    this.startedAt = cfg.now();
    this.lastActivity = this.startedAt;
  }

  start(): void {
    this.cfg.trace(`[hls] buffer ${this.cameraId} arranca (stream ${this.streamId})`);
    this.lifecycleTimer = setInterval(() => this.checkLifecycle(), this.cfg.lifecycleMs);
    (this.lifecycleTimer as { unref?: () => void }).unref?.();
    void this.run().catch((err: unknown) => this.stop(`error: ${errText(err)}`));
  }

  /** Hay algo que servir en la playlist. */
  get ready(): boolean {
    return this.segments.length > 0 && this.inits.size > 0;
  }

  /**
   * Listo para contestar un master: al menos `startMinSeconds` de vídeo
   * reciente del tramo actual. Con un solo segmento el reproductor arrancaba
   * pegado al borde, se quedaba sin datos al segundo y hls.js subía la latencia
   * en cada tirón; y con go2rtc renovando, una reconexión arrancaba con
   * segmentos viejos y se volvía a congelar.
   */
  get startable(): boolean {
    const last = this.segments[this.segments.length - 1];
    if (!this.ready || !last || this.periodSeconds < this.cfg.startMinSeconds) return false;
    // Nuevo de verdad: publicado hace poco y con vídeo de hace poco (tras un
    // atasco, go2rtc puede soltar de golpe vídeo de hace segundos).
    const now = this.cfg.now();
    return now - this.lastPublishAt < this.cfg.startStaleMs && now - (last.pdt + last.duration * 1000) < this.cfg.startStaleMs;
  }

  get lastActivityAt(): number {
    return this.lastActivity;
  }

  /** Estado para pruebas y diagnóstico. */
  stats(): { segments: number; bytes: number; inits: number; pendingRaw: number; pendingBytes: number; renewals: number; stopped: boolean } {
    return {
      segments: this.segments.length,
      bytes: this.bytes,
      inits: this.inits.size,
      pendingRaw: this.pendingRaw.length,
      pendingBytes: this.assembler?.pendingBytes ?? 0,
      renewals: this.renewals,
      stopped: this.stopped,
    };
  }

  /**
   * Cualquier petición de un visor: aleja la parada por inactividad y anula un
   * cierre pendiente si viene de otro visor. Las lecturas que llegan nada más
   * avisar del cierre son del propio visor que se va y no lo anulan; una
   * apertura explícita (`warm` o master) sí lo anula siempre.
   */
  touch(explicitOpen = false): void {
    const now = this.cfg.now();
    this.lastActivity = now;
    if (this.closeAt !== null && (explicitOpen || now - this.closeAt > this.cfg.closeIgnoreMs)) this.closeAt = null;
  }

  /** El modal avisa de que se cierra: se para en `closeGraceMs` si nadie más lee. */
  requestClose(): void {
    if (this.stopped) return;
    this.closeAt = this.cfg.now();
  }

  waitReady(timeoutMs: number): Promise<ReadyResult> {
    this.touch();
    if (this.startable) return Promise.resolve({ ok: true });
    if (this.stopped) {
      return Promise.resolve({ ok: false, reasons: this.reasons.slice(), elapsedMs: this.cfg.now() - this.startedAt, timedOut: false });
    }
    return new Promise((resolve) => {
      const waiter = (r: ReadyResult) => {
        clearTimeout(timer);
        resolve(r);
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ ok: false, reasons: this.reasons.slice(), elapsedMs: this.cfg.now() - this.startedAt, timedOut: true });
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  playlist(urls: PlaylistUrls): string | null {
    this.touch();
    if (!this.ready) return null;
    const listed = this.segments.slice(-this.cfg.listSegments);
    const first = listed[0];
    if (!first) return null;

    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:6',
      `#EXT-X-TARGETDURATION:${this.targetDuration}`,
      `#EXT-X-MEDIA-SEQUENCE:${first.seq}`,
      `#EXT-X-DISCONTINUITY-SEQUENCE:${first.cc}`,
    ];

    // Arranque en un keyframe: el último que quede al menos a startMinSeconds
    // del final (para no empezar sin colchón); si no hay, el último que haya.
    // Solo dentro del tramo actual: lo anterior a una renovación es viejo.
    let fromEnd = 0;
    let startOffset: number | null = null;
    let latestKey: number | null = null;
    const lastCc = listed[listed.length - 1]?.cc;
    for (let i = listed.length - 1; i >= 0; i--) {
      const s = listed[i];
      if (!s || s.cc !== lastCc) break;
      fromEnd += s.duration;
      if (!s.startsOnKey) continue;
      latestKey ??= fromEnd;
      if (fromEnd >= this.cfg.startMinSeconds) {
        startOffset = fromEnd;
        break;
      }
    }
    startOffset ??= latestKey;
    if (startOffset !== null) lines.push(`#EXT-X-START:TIME-OFFSET=-${startOffset.toFixed(3)},PRECISE=YES`);

    let prevInit = -1;
    for (const s of listed) {
      if (s !== first && s.discontinuity) lines.push('#EXT-X-DISCONTINUITY');
      if (s.initVersion !== prevInit) {
        lines.push(`#EXT-X-MAP:URI="${urls.init(s.initVersion)}"`);
        prevInit = s.initVersion;
      }
      lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(s.pdt).toISOString()}`);
      lines.push(`#EXTINF:${s.duration.toFixed(3)},`);
      lines.push(urls.segment(s.seq));
    }
    return lines.join('\n') + '\n';
  }

  init(version: number): Uint8Array | null {
    this.touch();
    return this.inits.get(version) ?? null;
  }

  segment(seq: number): Uint8Array | null {
    this.touch();
    return this.segments.find((s) => s.seq === seq)?.bytes ?? null;
  }

  stop(reason: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopReason = reason;
    this.ctrl.abort();
    if (this.lifecycleTimer) clearInterval(this.lifecycleTimer);
    this.lifecycleTimer = null;
    const held = this.bytes;
    const silence = this.silenceSeconds + (this.assembler?.silenceSeconds ?? 0);
    this.segments = [];
    this.bytes = 0;
    this.inits.clear();
    this.pendingRaw = [];
    this.assembler = null;
    this.upstreamInit = null;
    this.offsets = [];
    const waiters = this.waiters;
    this.waiters = [];
    const failure: ReadyResult = { ok: false, reasons: this.reasons.slice(), elapsedMs: this.cfg.now() - this.startedAt, timedOut: false };
    for (const w of waiters) w(failure);
    this.registry.forget(this);
    this.cfg.trace(
      `[hls] buffer ${this.cameraId} parado (${reason}) tras ${Math.round((this.cfg.now() - this.startedAt) / 1000)} s, ${this.renewals} renovaciones, ${Math.round(silence)} s de silencio insertado, ${Math.round(held / 1024)} KB liberados`,
    );
  }

  private checkLifecycle(): void {
    if (this.stopped) return;
    const now = this.cfg.now();
    if (this.waiters.length > 0) this.lastActivity = now;
    if (this.closeAt !== null && now - this.closeAt >= this.cfg.closeGraceMs) {
      this.stop('cerrado por el visor');
    } else if (now - this.lastActivity >= this.cfg.idleStopMs) {
      this.stop('sin peticiones');
    }
  }

  private log(entry: HlsBufferLogEntry): void {
    try {
      this.cfg.log?.(this.cameraId, entry);
    } catch {
      // El registro nunca rompe el buffer.
    }
  }

  private get(path: string): Promise<Response> {
    return this.cfg.fetch(`${this.cfg.go2rtcUrl}${path}`, {
      cache: 'no-store',
      signal: AbortSignal.any([this.ctrl.signal, AbortSignal.timeout(this.cfg.fetchTimeoutMs)]),
    });
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      if (!this.playlistPath) {
        const opened = await this.openUpstream();
        if (this.stopped) return;
        if (!opened) {
          if (this.renewals === 0 && !this.ready) {
            this.stop('go2rtc sin imagen');
          } else {
            this.log({
              level: 'warn',
              stage: 'hls-seg',
              message: 'No se pudo renovar la sesión HLS de go2rtc',
              detail: { reasons: summarize(this.reasons) },
            });
            this.stop('renovación fallida');
          }
          return;
        }
      }
      try {
        await this.pollOnce();
        this.fetchErrors = 0;
      } catch (err) {
        if (this.stopped) return;
        this.fetchErrors++;
        if (this.fetchErrors >= MAX_FETCH_ERRORS) this.renew(`${this.fetchErrors} errores seguidos (${errText(err)})`);
      }
      if (this.playlistPath && this.cfg.now() - this.lastNewSegmentAt >= this.cfg.stallRenewMs) {
        this.renew(`sin segmentos nuevos en ${Math.round(this.cfg.stallRenewMs / 1000)} s`);
      }
      await sleep(this.cfg.pollMs, this.ctrl.signal);
    }
  }

  /** Pide el master a go2rtc (arranca su consumidor HLS) con los mismos reintentos que el proxy anterior. */
  private async openUpstream(): Promise<boolean> {
    const t0 = this.cfg.now();
    const reasons: string[] = [];
    for (let attempt = 0; attempt < this.cfg.masterAttempts && !this.stopped; attempt++) {
      if (attempt > 0) await sleep(this.cfg.masterRetryMs, this.ctrl.signal);
      if (this.stopped) return false;
      try {
        // `&mp4` → fMP4 (init.mp4 + segment.m4s), lo único que este buffer sabe reagrupar.
        const res = await this.get(`/api/stream.m3u8?src=${encodeURIComponent(this.streamId)}&mp4`);
        if (!res.ok) {
          await discard(res);
          reasons.push(`HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const lines = text.split('\n').map((l) => l.trim());
        const refIdx = lines.findIndex((l) => l.length > 0 && !l.startsWith('#') && l.includes('hls/'));
        const ref = lines[refIdx];
        if (refIdx < 0 || !ref) {
          reasons.push('sin playlist (la cámara aún no da imagen)');
          continue;
        }
        const inf = lines.slice(0, refIdx).reverse().find((l) => l.startsWith('#EXT-X-STREAM-INF:'));
        if (inf) this.streamInf = inf.slice('#EXT-X-STREAM-INF:'.length);
        this.playlistPath = resolveUpstream('/api/stream.m3u8', ref);
        this.lastN = -1;
        this.upstreamInit = null;
        this.initPath = null;
        this.pendingRaw = [];
        this.assembler = null;
        this.offsets = [];
        this.lastNewSegmentAt = this.cfg.now();
        this.fetchErrors = 0;
        const ms = this.cfg.now() - t0;
        this.cfg.trace(`[hls] buffer ${this.cameraId} master go2rtc OK (intento ${attempt + 1}, ${ms} ms)`);
        if (attempt >= 5) {
          this.log({
            level: 'info',
            stage: 'hls-master',
            message: `Directo HLS listo tras ${attempt + 1} intentos (${ms} ms)`,
            detail: { reasons: summarize(reasons) },
          });
        }
        this.reasons = reasons;
        return true;
      } catch (err) {
        if (this.stopped) return false;
        reasons.push(errText(err));
      }
    }
    this.reasons = reasons;
    return false;
  }

  /** La sesión de go2rtc murió (404) o se atascó: se cierra lo pendiente y se abre otra. */
  private renew(reason: string): void {
    if (this.stopped || !this.playlistPath) return;
    this.renewals++;
    for (const seg of this.assembler?.flush() ?? []) this.publish(seg);
    this.silenceSeconds += this.assembler?.silenceSeconds ?? 0;
    this.playlistPath = null;
    this.assembler = null;
    this.upstreamInit = null;
    this.pendingRaw = [];
    this.discontinuityPending = this.nextSeq > 0;
    this.log({ level: 'info', stage: 'hls-seg', message: `Sesión HLS de go2rtc renovada (${reason})`, detail: { renewals: this.renewals } });
    this.cfg.trace(`[hls] buffer ${this.cameraId} renueva go2rtc (${reason})`);
  }

  private async pollOnce(): Promise<void> {
    const playlistPath = this.playlistPath;
    if (!playlistPath) return;
    const res = await this.get(playlistPath);
    if (res.status === 404) {
      await discard(res);
      this.renew('playlist 404');
      return;
    }
    if (!res.ok) {
      await discard(res);
      throw new Error(`playlist HTTP ${res.status}`);
    }
    const text = await res.text();
    const basePath = playlistPath.split('?')[0] ?? playlistPath;
    let mediaSeq = 0;
    let index = 0;
    const refs: { n: number; path: string }[] = [];
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        mediaSeq = Number.parseInt(line.slice(22), 10) || 0;
      } else if (line.startsWith('#EXT-X-MAP:')) {
        const uri = /URI="([^"]+)"/.exec(line)?.[1];
        if (uri) this.initPath = resolveUpstream(basePath, uri);
      } else if (!line.startsWith('#')) {
        const n = Number.parseInt(/[?&]n=(\d+)/.exec(line)?.[1] ?? '', 10);
        refs.push({ n: Number.isFinite(n) ? n : mediaSeq + index, path: resolveUpstream(basePath, line) });
        index++;
      }
    }

    for (const ref of refs) {
      if (ref.n <= this.lastN || this.stopped || this.playlistPath !== playlistPath) continue;
      const segRes = await this.get(ref.path);
      if (!segRes.ok) {
        await discard(segRes);
        // Se salta (hueco); si la sesión ha muerto, el siguiente playlist dará 404.
        this.lastN = ref.n;
        continue;
      }
      const bytes = new Uint8Array(await segRes.arrayBuffer());
      this.lastN = ref.n;
      this.lastNewSegmentAt = this.cfg.now();
      if (this.pendingRaw.length >= MAX_PENDING_RAW) this.pendingRaw.shift();
      this.pendingRaw.push({ bytes, at: this.cfg.now() });
    }

    if (!this.upstreamInit && this.pendingRaw.length > 0 && this.playlistPath === playlistPath) {
      await this.fetchInit(basePath);
    }
    if (this.upstreamInit && this.assembler) this.drainPending();
  }

  /** go2rtc responde 404 al init hasta que existe el primer segmento: se reintenta en cada vuelta. */
  private async fetchInit(basePath: string): Promise<void> {
    const path = this.initPath ?? resolveUpstream(basePath, `init.mp4${/\?id=[^&]+/.exec(this.playlistPath ?? '')?.[0] ?? ''}`);
    const res = await this.get(path);
    if (!res.ok) {
      await discard(res);
      return;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    let info: InitInfo;
    try {
      info = parseInit(bytes);
    } catch {
      return; // Respuesta que no es un init (p. ej. "404 page not found" con 200): se reintenta.
    }
    if (info.videoTrackId === null) {
      this.reasons.push('sin pista de vídeo');
      this.stop('sin pista de vídeo');
      return;
    }
    const current = this.inits.get(this.initVersion);
    if (!current || !sameBytes(current, bytes)) {
      this.initVersion++;
      this.inits.set(this.initVersion, bytes);
    }
    this.upstreamInit = bytes;
    this.assembler = new SegmentAssembler(info, {
      maxSegmentSeconds: this.cfg.maxSegmentSeconds,
      fallbackAfterSeconds: this.cfg.fallbackAfterSeconds,
    });
    // Sesión nueva de go2rtc, línea de tiempo nueva: la hora real se vuelve a estimar.
    this.offsets = [];
    this.seenVideoJumps = 0;
    if (this.assembler.audioUnaligned && !this.audioLogged) {
      this.audioLogged = true;
      this.log({
        level: 'warn',
        stage: 'hls-seg',
        message: 'Audio sin trama de silencio conocida: no se alinea con el vídeo',
      });
    }
  }

  private drainPending(): void {
    const assembler = this.assembler;
    if (!assembler) return;
    const pending = this.pendingRaw;
    this.pendingRaw = [];
    for (const { bytes, at } of pending) {
      for (const frag of splitFragments(bytes)) {
        let closed: AssembledSegment[];
        try {
          closed = assembler.push(frag, at);
        } catch {
          continue; // Fragmento ilegible: se descarta sin tirar la sesión.
        }
        for (const seg of closed) this.publish(seg);
      }
      if (assembler.videoJumps !== this.seenVideoJumps) {
        // El tiempo de vídeo se ha recolocado: la equivalencia con la hora real se vuelve a estimar.
        if (this.seenVideoJumps === 0) {
          this.log({
            level: 'info',
            stage: 'hls-seg',
            message: `go2rtc dio un salto de ${assembler.videoJumpSeconds.toFixed(2)} s en los tiempos del vídeo; se recoloca para no congelar la imagen`,
          });
        }
        this.seenVideoJumps = assembler.videoJumps;
        this.offsets = [];
      }
      // Hora de llegada frente al final del vídeo recibido: su mínimo reciente
      // (el menos retrasado) da la equivalencia tiempo de vídeo → hora real.
      if (assembler.lastVideoEnd !== null) {
        this.offsets.push(at - assembler.lastVideoEnd * 1000);
        if (this.offsets.length > OFFSET_SAMPLES) this.offsets.shift();
      }
      if (assembler.fallback && !this.fallbackLogged) {
        this.fallbackLogged = true;
        this.log({
          level: 'warn',
          stage: 'hls-seg',
          message: 'go2rtc no marca keyframes: segmentos cortados cada segundo sin alinear',
        });
      }
    }
  }

  private publish(seg: AssembledSegment): void {
    const offset = this.offsets.length > 0 ? Math.min(...this.offsets) : seg.arrivedAt - seg.mediaStart * 1000;
    let pdt = Math.round(seg.mediaStart * 1000 + offset);
    if (pdt <= this.lastPdt) pdt = this.lastPdt + 1;
    this.lastPdt = pdt;

    const discontinuity = this.discontinuityPending;
    this.discontinuityPending = false;
    if (discontinuity) this.cc++;
    this.segments.push({
      seq: this.nextSeq++,
      bytes: seg.bytes,
      duration: seg.duration,
      startsOnKey: seg.startsOnKey,
      pdt,
      initVersion: this.initVersion,
      discontinuity,
      cc: this.cc,
    });
    this.bytes += seg.bytes.length;
    if (discontinuity) this.periodSeconds = 0;
    this.periodSeconds += seg.duration;
    this.lastPublishAt = this.cfg.now();
    this.targetDuration = Math.max(this.targetDuration, Math.ceil(seg.duration));

    while (
      this.segments.length > this.cfg.keepSegments ||
      (this.bytes > this.cfg.maxBytes && this.segments.length > 1)
    ) {
      const old = this.segments.shift();
      if (old) this.bytes -= old.bytes.length;
    }
    const used = new Set(this.segments.map((s) => s.initVersion));
    used.add(this.initVersion);
    for (const v of this.inits.keys()) if (!used.has(v)) this.inits.delete(v);

    if (this.startable && this.waiters.length > 0) {
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w({ ok: true });
    }
  }
}

/** Agrupa motivos repetidos ("HTTP 500 ×3") para que el registro sea legible. */
export function summarize(reasons: string[]): string {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts].map(([r, n]) => (n > 1 ? `${r} ×${n}` : r)).join('; ');
}

// ─── Registro de sesiones ───────────────────────────────────────────────────

export class HlsBufferRegistry {
  private readonly cfg: ResolvedConfig;
  private readonly sessions = new Map<string, HlsBufferSession>();

  constructor(config: HlsBufferConfig) {
    this.cfg = {
      ...DEFAULTS,
      fetch: globalThis.fetch.bind(globalThis),
      now: Date.now,
      trace: (line: string) => console.log(line),
      ...config,
    } as ResolvedConfig;
  }

  get size(): number {
    return this.sessions.size;
  }

  get(cameraId: string): HlsBufferSession | undefined {
    return this.sessions.get(cameraId);
  }

  /** Abre la sesión de la cámara o se une a la que ya hay. */
  open(cameraId: string, streamId: string): HlsBufferSession {
    const existing = this.sessions.get(cameraId);
    if (existing && !existing.stopped && existing.streamId === streamId) {
      existing.touch(true);
      return existing;
    }
    existing?.stop('stream cambiado');
    while (this.sessions.size >= this.cfg.maxSessions) {
      let idlest: HlsBufferSession | null = null;
      for (const s of this.sessions.values()) {
        if (!idlest || s.lastActivityAt < idlest.lastActivityAt) idlest = s;
      }
      if (!idlest) break;
      idlest.stop('límite de sesiones');
    }
    const session = new HlsBufferSession(this, this.cfg, cameraId, streamId);
    this.sessions.set(cameraId, session);
    session.start();
    return session;
  }

  close(cameraId: string): void {
    this.sessions.get(cameraId)?.requestClose();
  }

  stopAll(reason = 'parada general'): void {
    for (const s of [...this.sessions.values()]) s.stop(reason);
  }

  /** Lo llama la sesión al parar. */
  forget(session: HlsBufferSession): void {
    if (this.sessions.get(session.cameraId) === session) this.sessions.delete(session.cameraId);
  }
}

const GLOBAL_KEY = Symbol.for('avyra.hlsBuffers');

/** Registro único del proceso (sobrevive al HMR de desarrollo). */
export function getHlsBuffers(config: HlsBufferConfig): HlsBufferRegistry {
  const g = globalThis as unknown as Record<symbol, HlsBufferRegistry | undefined>;
  return (g[GLOBAL_KEY] ??= new HlsBufferRegistry(config));
}
