/**
 * Cabeceras de una petición a la API del minero. Vive aparte de `twitch-miner`
 * para poder probarlo sin `server-only`.
 *
 * Desde la versión 2 el minero rechaza con 403 cualquier orden que no lleve
 * `x-tdm-request`, aunque no tenga contraseña puesta.
 */
export function minerHeaders(method: 'GET' | 'POST', body: unknown): Record<string, string> {
  return {
    ...(method === 'POST' ? { 'x-tdm-request': '1' } : {}),
    ...(body ? { 'content-type': 'application/json' } : {}),
  };
}
