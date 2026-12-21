#!/usr/bin/env node
// cv-worker: ejecuta Claude Code (sin herramientas) y tectonic para la sección
// Currículum de Avyra. No tiene base de datos ni secretos de la app: recibe el
// prompt o el cuerpo LaTeX, devuelve el JSON o el PDF, y no guarda nada.
//
//   POST /claude   {system, prompt, schema, timeoutMs?} → {ok, output, model, durationMs}
//   POST /compile  {kind: "cv"|"letter", body}           → {ok, tex, pdf (base64)}
//   GET  /health                                         → {ok, busy, model, versions}
//
// Un proceso pesado a la vez (la Pi va justa de memoria): una segunda llamada
// mientras hay otra en marcha recibe 409 busy.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const MAX_SCHEMA_BYTES = 100_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function defaultConfig(env = process.env) {
  return {
    port: Number(env.CV_WORKER_PORT ?? 8091),
    claudeCommand: [env.CLAUDE_BIN ?? 'claude'],
    tectonicCommand: [env.TECTONIC_BIN ?? 'tectonic'],
    model: env.CV_CLAUDE_MODEL || 'opus',
    fallbackModel: env.CV_CLAUDE_FALLBACK_MODEL || 'sonnet',
    templatesDir: env.CV_TEMPLATES_DIR ?? path.join(HERE, 'templates'),
    claudeTimeoutMs: Number(env.CV_CLAUDE_TIMEOUT_MS ?? 300_000),
    compileTimeoutMs: Number(env.CV_COMPILE_TIMEOUT_MS ?? 120_000),
    // tectonic sólo usa la caché que se llenó al construir la imagen: compilar
    // no descarga nada. Sólo prewarm.mjs lo apaga, para llenarla.
    onlyCached: true,
    versions: { claude: env.CLAUDE_CODE_VERSION ?? null, tectonic: env.TECTONIC_VERSION ?? null },
    // Lo único que hereda el CLI: ni secretos de otros servicios ni API keys.
    childEnv: {
      PATH: env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      HOME: env.HOME ?? os.homedir(),
      LANG: 'C.UTF-8',
      CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN ?? '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
      // En Windows (solo pruebas locales) node no arranca sin SystemRoot, y Git Bash lo pasa en mayúsculas.
      ...(process.platform === 'win32'
        ? { SystemRoot: env.SystemRoot ?? env.SYSTEMROOT ?? '', USERPROFILE: env.USERPROFILE ?? '' }
        : {}),
    },
  };
}

/** Argumentos de `claude -p`: sin herramientas, sin sesión, sin ajustes de proyecto ni MCP. */
export function claudeArgs({ system, schema, model, fallbackModel }) {
  return [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(schema),
    '--tools', '',
    '--no-session-persistence',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--model', model,
    ...(fallbackModel && fallbackModel !== model ? ['--fallback-model', fallbackModel] : []),
    '--system-prompt', system,
  ];
}

/**
 * Traduce lo que devolvió el CLI a éxito o a un código de error estable:
 * usage_limit, auth, invalid_output o failed (timeout se decide fuera).
 */
export function classifyClaudeResult(exitCode, stdout, stderr = '') {
  let result;
  try {
    result = JSON.parse(stdout.trim().split('\n').filter(Boolean).pop() ?? '');
  } catch {
    const text = `${stdout}\n${stderr}`.trim();
    if (/usage limit|rate limit|limit reached|\b429\b/i.test(text)) return { ok: false, code: 'usage_limit', message: text.slice(0, 500) };
    if (/authenticat|\b401\b|\b403\b|login/i.test(text)) return { ok: false, code: 'auth', message: text.slice(0, 500) };
    return { ok: false, code: 'failed', message: text.slice(0, 500) || `claude exited with code ${exitCode}` };
  }
  const message = typeof result?.result === 'string' ? result.result.slice(0, 500) : '';
  if (result?.is_error || exitCode !== 0) {
    const status = Number(result?.api_error_status);
    if (status === 429 || /usage limit|rate limit|limit reached|out of extra usage/i.test(message)) {
      return { ok: false, code: 'usage_limit', message };
    }
    if (status === 401 || status === 403 || /authenticat|login/i.test(message)) return { ok: false, code: 'auth', message };
    return { ok: false, code: 'failed', message: message || `claude exited with code ${exitCode}` };
  }
  const output = result?.structured_output;
  if (!output || typeof output !== 'object') {
    return { ok: false, code: 'invalid_output', message: message || 'No structured output in the answer' };
  }
  const models = Object.keys(result?.modelUsage ?? {});
  return { ok: true, output, models };
}

function killTree(child) {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ya terminó */
    }
  }
}

/** Ejecuta un comando con timeout; mata el árbol entero si se pasa. */
export function run(command, args, { cwd, env, input, timeoutMs }) {
  return new Promise((resolve) => {
    const [bin, ...prefix] = command;
    const child = spawn(bin, [...prefix, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, timedOut });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export async function runClaude(config, { system, prompt, schema, timeoutMs }) {
  const cwd = tmpDir('cv-claude-');
  const started = Date.now();
  try {
    const res = await run(config.claudeCommand, claudeArgs({ system, schema, model: config.model, fallbackModel: config.fallbackModel }), {
      cwd,
      env: config.childEnv,
      input: prompt,
      timeoutMs: Math.min(timeoutMs ?? config.claudeTimeoutMs, config.claudeTimeoutMs),
    });
    if (res.timedOut) return { ok: false, code: 'timeout', message: 'The model did not answer in time' };
    const classified = classifyClaudeResult(res.code, res.stdout, res.stderr);
    return { ...classified, durationMs: Date.now() - started };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

export async function compile(config, { kind, body }) {
  const preamble = fs.readFileSync(path.join(config.templatesDir, kind === 'letter' ? 'letter-preamble.tex' : 'cv-preamble.tex'), 'utf8');
  const tex = `${preamble}\n${body}`;
  const dir = tmpDir('cv-tex-');
  try {
    const texPath = path.join(dir, 'doc.tex');
    fs.writeFileSync(texPath, tex, 'utf8');
    const res = await run(
      config.tectonicCommand,
      ['--untrusted', ...(config.onlyCached === false ? [] : ['--only-cached']), '--chatter', 'minimal', '--keep-logs', '--outdir', dir, texPath],
      { cwd: dir, env: config.childEnv, timeoutMs: config.compileTimeoutMs },
    );
    if (res.timedOut) return { ok: false, code: 'timeout', message: 'The compiler did not finish in time' };
    const pdfPath = path.join(dir, 'doc.pdf');
    if (res.code !== 0 || !fs.existsSync(pdfPath)) {
      const logPath = path.join(dir, 'doc.log');
      const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : `${res.stdout}\n${res.stderr}`;
      return { ok: false, code: 'compile_error', message: 'LaTeX compilation failed', log: log.slice(-3000) };
    }
    return { ok: true, tex, pdf: fs.readFileSync(pdfPath).toString('base64') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

export function createWorker(config = defaultConfig()) {
  let busy = false;

  async function exclusive(res, fn) {
    if (busy) return send(res, 409, { ok: false, code: 'busy', message: 'Another job is running' });
    busy = true;
    try {
      const result = await fn();
      send(res, result.ok ? 200 : result.code === 'compile_error' ? 422 : 502, result);
    } finally {
      busy = false;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') {
        return send(res, 200, {
          ok: true,
          busy,
          model: config.model,
          versions: config.versions,
          hasToken: Boolean(config.childEnv.CLAUDE_CODE_OAUTH_TOKEN),
        });
      }
      if (req.method === 'POST' && req.url === '/claude') {
        const body = await readJson(req);
        if (typeof body.system !== 'string' || typeof body.prompt !== 'string' || !body.schema || typeof body.schema !== 'object') {
          return send(res, 400, { ok: false, code: 'bad_request', message: 'system, prompt and schema are required' });
        }
        if (JSON.stringify(body.schema).length > MAX_SCHEMA_BYTES) {
          return send(res, 400, { ok: false, code: 'bad_request', message: `The schema is larger than ${MAX_SCHEMA_BYTES} bytes` });
        }
        if (!config.childEnv.CLAUDE_CODE_OAUTH_TOKEN) {
          return send(res, 502, { ok: false, code: 'auth', message: 'CLAUDE_CODE_OAUTH_TOKEN is not set' });
        }
        return exclusive(res, () => runClaude(config, body));
      }
      if (req.method === 'POST' && req.url === '/compile') {
        const body = await readJson(req);
        if ((body.kind !== 'cv' && body.kind !== 'letter') || typeof body.body !== 'string' || !body.body.includes('\\begin{document}')) {
          return send(res, 400, { ok: false, code: 'bad_request', message: 'kind ("cv" or "letter") and a document body are required' });
        }
        return exclusive(res, () => compile(config, body));
      }
      send(res, 404, { ok: false, code: 'not_found' });
    } catch (err) {
      send(res, err.status ?? 500, { ok: false, code: 'bad_request', message: err.message });
    }
  });
  return { server, isBusy: () => busy };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = defaultConfig();
  const { server } = createWorker(config);
  server.listen(config.port, () => {
    console.log(`[cv-worker] listening on ${config.port} (model ${config.model})`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
