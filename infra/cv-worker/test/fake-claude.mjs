// `claude` falso para los tests: lee el prompt de stdin y responde según FAKE_MODE.
import fs from 'node:fs';

const args = process.argv.slice(2);
const prompt = fs.readFileSync(0, 'utf8');
const mode = process.env.FAKE_MODE ?? 'success';
const base = { type: 'result', subtype: 'success', session_id: 's', num_turns: 1, duration_ms: 10 };
const schemaArg = args[args.indexOf('--json-schema') + 1];
if (process.env.FAKE_ARGS_FILE) fs.writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ args, prompt, env: process.env }));

switch (mode) {
  case 'success':
    console.log(JSON.stringify({
      ...base,
      is_error: false,
      result: '{"answer":42}',
      structured_output: { answer: 42, schemaKeys: Object.keys(JSON.parse(schemaArg).properties ?? {}) },
      modelUsage: { 'claude-opus-5-5': { inputTokens: 100, outputTokens: 10 } },
    }));
    break;
  case 'auth':
    console.log(JSON.stringify({ ...base, is_error: true, api_error_status: 401, terminal_reason: 'api_error', result: 'Failed to authenticate. API Error: 401 OAuth access token is invalid.' }));
    process.exit(1);
    break;
  case 'usage':
    console.log(JSON.stringify({ ...base, is_error: true, api_error_status: 429, terminal_reason: 'api_error', result: 'Claude usage limit reached. Your limit will reset at 5pm.' }));
    process.exit(1);
    break;
  case 'no-output':
    console.log(JSON.stringify({ ...base, is_error: false, result: 'Sure! Here is some prose instead of JSON.' }));
    break;
  case 'garbage':
    process.stdout.write('panic: something broke\n');
    process.exit(2);
    break;
  case 'hang':
    setInterval(() => {}, 1000);
    break;
}
