import { request } from 'node:http';

/**
 * Cliente de `pc-power`, el contenedor que enciende, suspende y apaga el PC.
 *
 * Habla por un socket Unix (`fetch` no sabe) porque ese contenedor va en la red
 * del host y no abre ningún puerto.
 */

export const PC_ACTIONS = ['wake', 'suspend', 'shutdown', 'cancel'] as const;
export type PcAction = (typeof PC_ACTIONS)[number];

export interface PcStatus {
  online: boolean;
  /** Acción pedida que aún no se ha cumplido. */
  pending: { action: Exclude<PcAction, 'cancel'>; remainingSeconds: number } | null;
  /** Última acción que no llegó a cumplirse. */
  failed: Exclude<PcAction, 'cancel'> | null;
}

export type PcResult = { ok: true; status: PcStatus } | { ok: false; code: string; http: number };

/** Más que los 15 s que el servicio espera al PC, menos que el corte del túnel. */
const TIMEOUT_MS = 20_000;

export function callPcPower(
  socketPath: string | undefined,
  action: PcAction | 'status',
  timeoutMs = TIMEOUT_MS,
): Promise<PcResult> {
  if (!socketPath) return Promise.resolve({ ok: false, code: 'not_configured', http: 503 });
  return new Promise((resolve) => {
    const unavailable = () => resolve({ ok: false, code: 'unavailable', http: 503 });
    const req = request(
      {
        socketPath,
        path: `/${action}`,
        method: action === 'status' ? 'GET' : 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', unavailable);
        res.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as PcStatus & { error?: string };
            const http = res.statusCode ?? 502;
            if (http === 200) resolve({ ok: true, status: body });
            else resolve({ ok: false, code: body.error ?? 'unknown', http });
          } catch {
            unavailable();
          }
        });
      },
    );
    req.on('error', unavailable);
    req.end();
  });
}
