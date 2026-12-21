/**
 * Cliente del cv-worker (Claude Code + tectonic en su propio contenedor) y el
 * candado que garantiza que el worker nunca vea dos procesos a la vez.
 *
 * Sin dependencias de Next ni de la BD: los tests le pasan un `fetch` falso.
 */

export type WorkerFailureCode =
  | 'not_configured'
  | 'unreachable'
  | 'busy'
  | 'usage_limit'
  | 'auth'
  | 'timeout'
  | 'invalid_output'
  | 'compile_error'
  | 'failed';

export interface WorkerFailure {
  ok: false;
  code: WorkerFailureCode;
  message: string;
  /** Cola del log de LaTeX, sólo en `compile_error`. */
  log?: string;
}

export type ClaudeResult = { ok: true; output: unknown; models: string[] } | WorkerFailure;
export type CompileResult = { ok: true; tex: string; pdf: Buffer } | WorkerFailure;
export type HealthResult =
  | {
      ok: true;
      busy: boolean;
      model: string;
      /** Si el worker tiene `CLAUDE_CODE_OAUTH_TOKEN`; sin él puede compilar pero no generar. */
      hasToken: boolean;
      versions: { claude: string | null; tectonic: string | null };
    }
  | WorkerFailure;

export interface ClaudeRequest {
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
}

export interface CvWorker {
  claude(input: ClaudeRequest): Promise<ClaudeResult>;
  compile(input: { kind: 'cv' | 'letter'; body: string }): Promise<CompileResult>;
  health(): Promise<HealthResult>;
}

const KNOWN_CODES = new Set<WorkerFailureCode>([
  'busy',
  'usage_limit',
  'auth',
  'timeout',
  'invalid_output',
  'compile_error',
  'failed',
]);

// Un poco más que los límites del worker (300 s y 120 s): que corte él y
// devuelva su error, en vez de cortar aquí sin saber qué pasó.
const CLAUDE_TIMEOUT_MS = 330_000;
const COMPILE_TIMEOUT_MS = 150_000;
const HEALTH_TIMEOUT_MS = 5_000;

export interface WorkerClientOptions {
  fetch?: typeof fetch;
  claudeTimeoutMs?: number;
  compileTimeoutMs?: number;
}

export function createWorkerClient(baseUrl: string | undefined, opts: WorkerClientOptions = {}): CvWorker {
  const doFetch = opts.fetch ?? fetch;

  async function call(path: string, body: unknown, timeoutMs: number): Promise<{ ok: true; data: Record<string, unknown> } | WorkerFailure> {
    if (!baseUrl) return { ok: false, code: 'not_configured', message: 'CV_WORKER_URL is not set' };
    let res: Response;
    try {
      res = await doFetch(new URL(path, baseUrl), {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        return { ok: false, code: 'timeout', message: 'The CV worker did not answer in time' };
      }
      return { ok: false, code: 'unreachable', message: err instanceof Error ? err.message : String(err) };
    }
    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      return { ok: false, code: 'failed', message: `The CV worker answered ${res.status} without JSON` };
    }
    if (res.status === 409) return { ok: false, code: 'busy', message: 'The CV worker is busy' };
    if (json.ok === true && res.ok) return { ok: true, data: json };
    const code = KNOWN_CODES.has(json.code as WorkerFailureCode) ? (json.code as WorkerFailureCode) : 'failed';
    return {
      ok: false,
      code,
      message: typeof json.message === 'string' ? json.message : `The CV worker answered ${res.status}`,
      ...(typeof json.log === 'string' ? { log: json.log } : {}),
    };
  }

  return {
    async claude(input) {
      const res = await call('/claude', input, opts.claudeTimeoutMs ?? CLAUDE_TIMEOUT_MS);
      if (!res.ok) return res;
      const { output, models } = res.data;
      return { ok: true, output, models: Array.isArray(models) ? (models as string[]) : [] };
    },
    async compile(input) {
      const res = await call('/compile', input, opts.compileTimeoutMs ?? COMPILE_TIMEOUT_MS);
      if (!res.ok) return res;
      const { tex, pdf } = res.data;
      if (typeof tex !== 'string' || typeof pdf !== 'string') {
        return { ok: false, code: 'failed', message: 'The CV worker returned no document' };
      }
      return { ok: true, tex, pdf: Buffer.from(pdf, 'base64') };
    },
    async health() {
      const res = await call('/health', undefined, HEALTH_TIMEOUT_MS);
      if (!res.ok) return res;
      const { data } = res;
      const versions = (data.versions ?? {}) as { claude?: string | null; tectonic?: string | null };
      return {
        ok: true,
        busy: data.busy === true,
        model: typeof data.model === 'string' ? data.model : '',
        hasToken: data.hasToken !== false,
        versions: { claude: versions.claude ?? null, tectonic: versions.tectonic ?? null },
      };
    },
  };
}

/**
 * Candado en memoria: la cola espera su turno (`run`) y las peticiones del
 * usuario que deben contestar enseguida (re-render, compilar la carta) no
 * esperan (`tryRun`): si hay una generación en marcha contestan "ocupado".
 */
export interface WorkerLock {
  readonly busy: boolean;
  run<T>(fn: () => Promise<T>): Promise<T>;
  tryRun<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }>;
}

export function createWorkerLock(): WorkerLock {
  let held = false;
  const waiters: Array<() => void> = [];

  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else held = false;
  };

  return {
    get busy() {
      return held;
    },
    async run(fn) {
      if (held) await new Promise<void>((resolve) => waiters.push(resolve));
      else held = true;
      try {
        return await fn();
      } finally {
        release();
      }
    },
    async tryRun(fn) {
      if (held) return { ok: false };
      held = true;
      try {
        return { ok: true, value: await fn() };
      } finally {
        release();
      }
    },
  };
}
