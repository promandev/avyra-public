/**
 * Qué URL de cámara se acepta, en un único sitio.
 *
 * Se usa igual al guardar (acciones del panel) y al usar (cada ruta que se
 * conecta a una cámara o registra su fuente en go2rtc). Solo pasa una IPv4
 * literal de la LAN (10/8 o 192.168/16): nada de nombres de host, ni del rango
 * de Docker (172.16/12), ni loopback, ni direcciones públicas. Sin resolver
 * DNS, la comprobación es síncrona y el DNS rebinding es imposible, también
 * para go2rtc, que resuelve los nombres por su cuenta.
 *
 * Sin imports `@/` ni APIs de Next: lo cargan los tests de `node --test`.
 */
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

import { CAMERA_URL_MASK } from './camera-url-mask.ts';

export type CameraUrlScheme = 'http:' | 'https:' | 'rtsp:';

/** Snapshot y tarjeta SD: la app les habla por HTTP. */
export const HTTP_CAMERA_SCHEMES: readonly CameraUrlScheme[] = ['http:', 'https:'];
/** URL del stream: RTSP, o HTTP (MJPEG, ONVIF) que go2rtc sabe leer. */
export const STREAM_CAMERA_SCHEMES: readonly CameraUrlScheme[] = ['rtsp:', 'http:', 'https:'];

export type CameraUrlRefusal =
  | 'characters' // espacios, caracteres de control o `#` (go2rtc lee `#` como opciones)
  | 'invalid' // no es una URL
  | 'scheme' // esquema fuera de la lista
  | 'host' // no es una IPv4 literal
  | 'range' // IPv4 fuera de 10/8 y 192.168/16
  | 'own-subnet'; // subred de una interfaz propia del contenedor (red de Docker)

export type CameraUrlCheck =
  | { ok: true; url: string }
  | { ok: false; reason: CameraUrlRefusal };

export type Subnet = { network: number; mask: number };

export type CameraUrlGuardOptions = {
  schemes: readonly CameraUrlScheme[];
  /** Solo para tests: sustituye a las subredes propias detectadas. */
  ownSubnets?: readonly Subnet[];
};

const FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f#]/;
const OCTET = /^(0|[1-9]\d{0,2})$/;

/** `a.b.c.d` estricto (sin ceros a la izquierda, que algunos resuelven en octal) → entero. */
function parseIpv4(host: string): number | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!OCTET.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

function inRange(ip: number, base: string, bits: number): boolean {
  const network = parseIpv4(base);
  if (network === null) return false;
  const size = 2 ** (32 - bits);
  return ip >= network && ip < network + size;
}

let cachedOwnSubnets: Subnet[] | null = null;

/**
 * Subredes IPv4 de las interfaces propias, solo dentro de un contenedor. En
 * `pnpm dev` la subred propia ES la LAN de las cámaras, así que fuera de Docker
 * la regla no aplica. Dentro, son redes de Docker que hoy viven en 172.16/12
 * pero que Docker puede sacar de 192.168.x cuando ese rango se agota.
 */
function detectOwnSubnets(): Subnet[] {
  if (cachedOwnSubnets) return cachedOwnSubnets;
  const subnets: Subnet[] = [];
  if (existsSync('/.dockerenv')) {
    for (const list of Object.values(networkInterfaces())) {
      for (const iface of list ?? []) {
        if (iface.family !== 'IPv4' || iface.internal) continue;
        const address = parseIpv4(iface.address);
        const mask = parseIpv4(iface.netmask);
        if (address === null || mask === null) continue;
        subnets.push({ network: andMask(address, mask), mask });
      }
    }
  }
  cachedOwnSubnets = subnets;
  return subnets;
}

function andMask(ip: number, mask: number): number {
  return ((ip & mask) >>> 0);
}

function rangeRefusal(
  ip: number,
  ownSubnets: readonly Subnet[],
): 'range' | 'own-subnet' | null {
  if (!inRange(ip, '10.0.0.0', 8) && !inRange(ip, '192.168.1.x', 16)) return 'range';
  for (const s of ownSubnets) {
    if (andMask(ip, s.mask) === s.network) return 'own-subnet';
  }
  return null;
}

/**
 * La comprobación de rango sola, para descubrimiento y sondeo: ¿se puede
 * contactar esta IPv4 como cámara?
 */
export function isAllowedCameraIp(
  host: string,
  ownSubnets: readonly Subnet[] = detectOwnSubnets(),
): boolean {
  const ip = parseIpv4(host);
  if (ip === null) return false;
  return rangeRefusal(ip, ownSubnets) === null;
}

export function checkCameraUrl(raw: string, options: CameraUrlGuardOptions): CameraUrlCheck {
  if (typeof raw !== 'string' || raw.length === 0 || FORBIDDEN_CHARS.test(raw)) {
    return { ok: false, reason: 'characters' };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (!options.schemes.includes(url.protocol as CameraUrlScheme)) {
    return { ok: false, reason: 'scheme' };
  }
  // En http(s) `URL` ya normaliza 0x7f000001, 2130706433, 0x7f.1… a cuatro
  // números; en rtsp (esquema no especial) el host queda tal cual y el
  // análisis estricto de abajo lo rechaza.
  const ip = parseIpv4(url.hostname);
  if (ip === null) return { ok: false, reason: 'host' };
  const refusal = rangeRefusal(ip, options.ownSubnets ?? detectOwnSubnets());
  if (refusal) return { ok: false, reason: refusal };
  return { ok: true, url: url.href };
}

// ── Contraseñas enmascaradas ─────────────────────────────────────────────────

export { CAMERA_URL_MASK };

const SECRET_QUERY_KEYS = new Set(['pwd', 'password', 'pass', 'passwd', 'token', 'key']);

type QueryPair = { raw: string; key: string | null; value: string | null };

function splitQuery(search: string): QueryPair[] {
  const query = search.startsWith('?') ? search.slice(1) : search;
  if (!query) return [];
  return query.split('&').map((raw) => {
    const eq = raw.indexOf('=');
    if (eq < 0) return { raw, key: null, value: null };
    let key: string;
    try {
      key = decodeURIComponent(raw.slice(0, eq).replace(/\+/g, ' '));
    } catch {
      key = raw.slice(0, eq);
    }
    return { raw, key, value: raw.slice(eq + 1) };
  });
}

function isSecretKey(key: string | null): key is string {
  return key !== null && SECRET_QUERY_KEYS.has(key.toLowerCase());
}

/**
 * La URL para el formulario de edición: usuario, host y ruta a la vista, la
 * contraseña y los parámetros con pinta de credencial sustituidos por la
 * máscara. Si no se puede interpretar, no se devuelve nada.
 */
export function maskCameraUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.password) url.password = CAMERA_URL_MASK;
  const pairs = splitQuery(url.search);
  if (pairs.some((p) => isSecretKey(p.key) && p.value)) {
    const masked = pairs.map((p) =>
      isSecretKey(p.key) && p.value ? `${p.raw.slice(0, p.raw.indexOf('='))}=${CAMERA_URL_MASK}` : p.raw,
    );
    url.search = `?${masked.join('&')}`;
  }
  return url.href;
}

/**
 * Vuelve a poner la contraseña guardada donde el formulario trae la máscara,
 * pero solo si esquema, host y puerto no han cambiado: la contraseña de una
 * cámara nunca viaja a otro sitio. Una URL sin máscara se devuelve tal cual.
 */
export function restoreMaskedPassword(
  submitted: string,
  stored: string | null,
): { ok: true; url: string } | { ok: false } {
  if (!submitted.includes(CAMERA_URL_MASK)) return { ok: true, url: submitted };
  if (!stored) return { ok: false };
  let next: URL;
  let prev: URL;
  try {
    next = new URL(submitted);
    prev = new URL(stored);
  } catch {
    return { ok: false };
  }
  if (
    next.protocol !== prev.protocol ||
    next.hostname !== prev.hostname ||
    next.port !== prev.port
  ) {
    return { ok: false };
  }

  if (next.password === CAMERA_URL_MASK) {
    if (!prev.password) return { ok: false };
    next.password = prev.password;
  }

  const pairs = splitQuery(next.search);
  if (pairs.some((p) => isSecretKey(p.key) && p.value === CAMERA_URL_MASK)) {
    const storedPairs = splitQuery(prev.search);
    const restored: string[] = [];
    for (const p of pairs) {
      if (isSecretKey(p.key) && p.value === CAMERA_URL_MASK) {
        const original = storedPairs.find((s) => s.key === p.key && s.value);
        if (!original) return { ok: false };
        restored.push(original.raw);
      } else {
        restored.push(p.raw);
      }
    }
    next.search = `?${restored.join('&')}`;
  }

  const href = next.href;
  // La máscara en cualquier otro sitio (ruta, usuario…) no se sabe restaurar.
  if (href.includes(CAMERA_URL_MASK)) return { ok: false };
  return { ok: true, url: href };
}
