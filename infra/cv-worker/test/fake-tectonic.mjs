// `tectonic` falso para los tests: escribe un PDF mínimo junto al .tex o falla según FAKE_MODE.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const texPath = args[args.length - 1];
const outdir = args[args.indexOf('--outdir') + 1];
const mode = process.env.FAKE_MODE ?? 'success';
if (process.env.FAKE_ARGS_FILE) fs.writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ args, tex: fs.readFileSync(texPath, 'utf8') }));

if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else if (mode === 'error' || fs.readFileSync(texPath, 'utf8').includes('\\undefinedmacro')) {
  fs.writeFileSync(path.join(outdir, 'doc.log'), 'This is XeTeX\n! Undefined control sequence.\nl.42 \\undefinedmacro\n');
  process.exit(1);
} else {
  fs.writeFileSync(path.join(outdir, 'doc.pdf'), '%PDF-1.5\nfake\n%%EOF\n');
}
