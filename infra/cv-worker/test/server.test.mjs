import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { classifyClaudeResult, claudeArgs, createWorker, defaultConfig, MAX_SCHEMA_BYTES } from '../server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argsFile = path.join(os.tmpdir(), `cv-worker-args-${process.pid}.json`);

function config(mode, extra = {}) {
  const base = defaultConfig({ ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-test' });
  return {
    ...base,
    claudeCommand: [process.execPath, path.join(HERE, 'fake-claude.mjs')],
    tectonicCommand: [process.execPath, path.join(HERE, 'fake-tectonic.mjs')],
    templatesDir: path.join(HERE, '..', 'templates'),
    childEnv: { ...base.childEnv, FAKE_MODE: mode, FAKE_ARGS_FILE: argsFile },
    claudeTimeoutMs: 1500,
    compileTimeoutMs: 1500,
    ...extra,
  };
}

const servers = [];
async function start(cfg) {
  const worker = createWorker(cfg);
  await new Promise((r) => worker.server.listen(0, '127.0.0.1', r));
  servers.push(worker.server);
  const { port } = worker.server.address();
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { call, worker };
}

after(() => {
  for (const s of servers) s.close();
  fs.rmSync(argsFile, { force: true });
});

const claudeBody = { system: 'Select bullets.', prompt: 'POSTING TEXT', schema: { type: 'object', properties: { a: {}, b: {} } } };
const cvBody = '\\begin{document}\nHello\n\\end{document}\n';

test('claude runs with every tool disabled and the prompt on stdin', async () => {
  const { call } = await start(config('success'));
  const res = await call('POST', '/claude', claudeBody);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.output, { answer: 42, schemaKeys: ['a', 'b'] });
  assert.deepEqual(res.body.models, ['claude-opus-5-5']);
  const seen = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
  assert.equal(seen.prompt, 'POSTING TEXT');
  assert.equal(seen.args[seen.args.indexOf('--tools') + 1], '');
  assert.equal(seen.args[seen.args.indexOf('--setting-sources') + 1], '');
  for (const flag of ['-p', '--no-session-persistence', '--strict-mcp-config']) assert.ok(seen.args.includes(flag));
  assert.equal(seen.args[seen.args.indexOf('--model') + 1], 'opus');
  assert.equal(seen.args[seen.args.indexOf('--fallback-model') + 1], 'sonnet');
  assert.equal(seen.args[seen.args.indexOf('--system-prompt') + 1], 'Select bullets.');
  // Solo hereda lo imprescindible: nada de DATABASE_URL ni API keys.
  assert.equal(seen.env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-oat01-test');
  assert.equal(seen.env.DATABASE_URL, undefined);
  assert.equal(seen.env.ANTHROPIC_API_KEY, undefined);
});

test('an invalid token maps to auth', async () => {
  const { call } = await start(config('auth'));
  const res = await call('POST', '/claude', claudeBody);
  assert.equal(res.status, 502);
  assert.equal(res.body.code, 'auth');
});

test('the plan usage limit maps to usage_limit', async () => {
  const { call } = await start(config('usage'));
  const res = await call('POST', '/claude', claudeBody);
  assert.equal(res.body.code, 'usage_limit');
  assert.match(res.body.message, /usage limit/);
});

test('prose without structured output maps to invalid_output', async () => {
  const { call } = await start(config('no-output'));
  assert.equal((await call('POST', '/claude', claudeBody)).body.code, 'invalid_output');
});

test('non-JSON output maps to failed', async () => {
  const { call } = await start(config('garbage'));
  const res = await call('POST', '/claude', claudeBody);
  assert.equal(res.body.code, 'failed');
  assert.match(res.body.message, /panic/);
});

test('a hung model is killed, reported as timeout, and the worker stays available', async () => {
  const cfg = config('hang');
  const { call, worker } = await start(cfg);
  const res = await call('POST', '/claude', claudeBody);
  assert.equal(res.body.code, 'timeout');
  assert.equal(worker.isBusy(), false);
  cfg.childEnv.FAKE_MODE = 'success';
  assert.equal((await call('POST', '/claude', claudeBody)).status, 200);
});

test('a second job while one runs gets 409 busy', async () => {
  const cfg = config('hang', { claudeTimeoutMs: 1200 });
  const { call } = await start(cfg);
  const first = call('POST', '/claude', claudeBody);
  await new Promise((r) => setTimeout(r, 300));
  const second = await call('POST', '/compile', { kind: 'cv', body: cvBody });
  assert.equal(second.status, 409);
  assert.equal(second.body.code, 'busy');
  assert.equal((await first).body.code, 'timeout');
});

test('oversized schemas and bad requests are refused', async () => {
  const { call } = await start(config('success'));
  const big = { type: 'object', description: 'x'.repeat(MAX_SCHEMA_BYTES) };
  assert.equal((await call('POST', '/claude', { ...claudeBody, schema: big })).status, 400);
  assert.equal((await call('POST', '/claude', { prompt: 'x' })).status, 400);
  assert.equal((await call('POST', '/compile', { kind: 'poster', body: cvBody })).status, 400);
  assert.equal((await call('GET', '/nope')).status, 404);
});

test('without a token the worker answers auth without running anything', async () => {
  const cfg = config('success');
  cfg.childEnv.CLAUDE_CODE_OAUTH_TOKEN = '';
  const { call } = await start(cfg);
  assert.equal((await call('POST', '/claude', claudeBody)).body.code, 'auth');
});

test('compile prepends the right preamble and returns the PDF and the full tex', async () => {
  const { call } = await start(config('success'));
  const res = await call('POST', '/compile', { kind: 'cv', body: cvBody });
  assert.equal(res.status, 200);
  assert.equal(Buffer.from(res.body.pdf, 'base64').toString('utf8').slice(0, 8), '%PDF-1.5');
  assert.ok(res.body.tex.startsWith(fs.readFileSync(path.join(HERE, '..', 'templates', 'cv-preamble.tex'), 'utf8')));
  assert.ok(res.body.tex.endsWith(cvBody));
  const seen = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
  for (const flag of ['--untrusted', '--only-cached']) assert.ok(seen.args.includes(flag));

  const letter = await call('POST', '/compile', { kind: 'letter', body: cvBody });
  assert.ok(letter.body.tex.startsWith(fs.readFileSync(path.join(HERE, '..', 'templates', 'letter-preamble.tex'), 'utf8')));
});

test('a LaTeX error returns 422 with the end of the log', async () => {
  const { call } = await start(config('success'));
  const res = await call('POST', '/compile', { kind: 'cv', body: '\\begin{document}\n\\undefinedmacro\n\\end{document}\n' });
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'compile_error');
  assert.match(res.body.log, /Undefined control sequence/);
});

test('a hung compiler is reported as timeout', async () => {
  const { call } = await start(config('hang'));
  assert.equal((await call('POST', '/compile', { kind: 'cv', body: cvBody })).body.code, 'timeout');
});

test('health reports model, versions and busy state', async () => {
  const { call } = await start(config('success', { versions: { claude: '2.1.302', tectonic: '0.17.0' } }));
  assert.deepEqual((await call('GET', '/health')).body, {
    ok: true,
    busy: false,
    model: 'opus',
    versions: { claude: '2.1.302', tectonic: '0.17.0' },
    hasToken: true,
  });
});

test('recorded CLI outputs are classified', () => {
  // Salida real del CLI con un token inválido (2.1.302), recortada.
  const auth = '{"stop_reason":"stop_sequence","modelUsage":{},"terminal_reason":"api_error","is_error":true,"num_turns":1,"subtype":"success","api_error_status":401,"result":"Failed to authenticate. API Error: 401 OAuth access token is invalid.","type":"result"}';
  assert.equal(classifyClaudeResult(1, auth).code, 'auth');
  const ok = '{"type":"result","subtype":"success","is_error":false,"result":"{}","structured_output":{"x":1},"modelUsage":{"claude-opus-5-5":{}}}';
  assert.deepEqual(classifyClaudeResult(0, ok), { ok: true, output: { x: 1 }, models: ['claude-opus-5-5'] });
  assert.equal(classifyClaudeResult(1, '', 'Error: You have hit your usage limit').code, 'usage_limit');
  assert.equal(classifyClaudeResult(0, '{"is_error":false,"result":"hi"}').code, 'invalid_output');
});

test('claude args never enable tools', () => {
  const args = claudeArgs({ system: 's', schema: {}, model: 'opus', fallbackModel: 'opus' });
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(!args.includes('--fallback-model'));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
});
