/**
 * Descarga de calendarios iCal de una URL que ha escrito una persona, así que
 * hay que impedir que sirva para mirar la red de casa: sólo HTTPS, sólo
 * direcciones públicas (también tras cada redirección) y con topes de tiempo y
 * tamaño. La comprobación va en el `lookup` de la propia conexión, de modo que un
 * DNS que cambie entre validar y conectar no cuela nada.
 */

import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createGunzip } from 'node:zlib';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2000;

export type IcalFetchErrorCode =
  | 'invalid_url'
  | 'blocked_address'
  | 'timeout'
  | 'too_large'
  | 'http_status'
  | 'too_many_redirects'
  | 'not_calendar'
  | 'network';

export class IcalFetchError extends Error {
  code: IcalFetchErrorCode;

  constructor(code: IcalFetchErrorCode) {
    super(code);
    this.name = 'IcalFetchError';
    this.code = code;
  }
}

/** Rangos IPv4 que no son Internet. Las IPv6 «mapeadas» caen en las mismas reglas. */
const blocked4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.1.x', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked4.addSubnet(net, prefix, 'ipv4');
}

const mapped6 = new BlockList();
mapped6.addSubnet('::ffff:0:0', 96, 'ipv6');

/** En IPv6 es al revés: sólo se admite el unicast global, menos lo que envuelve IPv4. */
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const special6 = new BlockList();
special6.addSubnet('2001::', 32, 'ipv6'); // Teredo
special6.addSubnet('2001:db8::', 32, 'ipv6'); // documentación
special6.addSubnet('2002::', 16, 'ipv6'); // 6to4

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, 'ipv4');
  if (family !== 6 || address.includes('%')) return false;
  if (mapped6.check(address, 'ipv6')) return !blocked4.check(address, 'ipv6');
  return global6.check(address, 'ipv6') && !special6.check(address, 'ipv6');
}

/**
 * `webcal://` pasa a `https://`. Lanza si no es una URL HTTPS sin credenciales o
 * si el host es directamente una dirección interna (para una IP literal no hay
 * consulta DNS, así que el `lookup` no llegaría a verla).
 */
export function normalizeCalendarUrl(raw: string): URL {
  const text = raw.trim().replace(/^webcals?:\/\//i, 'https://');
  if (!text || text.length > MAX_URL_LENGTH) throw new IcalFetchError('invalid_url');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new IcalFetchError('invalid_url');
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) {
    throw new IcalFetchError('invalid_url');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw new IcalFetchError('blocked_address');
  url.hash = '';
  return url;
}

const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    const first = addresses[0];
    // Basta una dirección interna entre las respuestas para rechazar el nombre.
    if (!first || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new IcalFetchError('blocked_address'), '');
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

type Response = { redirect: string } | { body: string };

function getOnce(url: URL, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        // Conexión nueva siempre: una reutilizada no pasaría por el `lookup`.
        agent: false,
        lookup: publicOnlyLookup,
        signal,
        headers: {
          Accept: 'text/calendar, text/plain;q=0.8',
          'Accept-Encoding': 'gzip',
          'User-Agent': 'Avyra',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          resolve({ redirect: res.headers.location });
          res.destroy();
          return;
        }
        if (status !== 200) {
          reject(new IcalFetchError('http_status'));
          res.destroy();
          return;
        }
        const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(createGunzip()) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          // El tope es sobre lo descomprimido: un gzip diminuto puede inflarse mucho.
          if (size > MAX_BYTES) {
            reject(new IcalFetchError('too_large'));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8') }));
        stream.on('error', reject);
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** El texto del calendario, o un `IcalFetchError` con el motivo. */
export async function fetchIcs(raw: string): Promise<string> {
  let url = normalizeCalendarUrl(raw);
  // Un solo plazo para toda la cadena, redirecciones incluidas.
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await getOnce(url, signal);
      if ('body' in res) {
        if (!res.body.includes('BEGIN:VCALENDAR')) throw new IcalFetchError('not_calendar');
        return res.body;
      }
      url = normalizeCalendarUrl(new URL(res.redirect, url).toString());
    }
    throw new IcalFetchError('too_many_redirects');
  } catch (error) {
    if (error instanceof IcalFetchError) throw error;
    throw new IcalFetchError(signal.aborted ? 'timeout' : 'network');
  }
}
