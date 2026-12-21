#!/usr/bin/env node
// Llena y comprueba la caché de tectonic con documentos sintéticos (prewarm/).
//
//   node prewarm.mjs --fetch   compila descargando lo que falte (sólo al construir la imagen)
//   node prewarm.mjs           compila con --only-cached; falla si falta algo
//
// El worker siempre compila con --only-cached, así que cualquier paquete o fuente
// que use la plantilla tiene que pasar por aquí. Si cambias las plantillas,
// reconstruye la imagen.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, defaultConfig } from './server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fetchMode = process.argv.includes('--fetch');
const config = { ...defaultConfig(), onlyCached: !fetchMode, compileTimeoutMs: 600_000 };

const dir = path.join(HERE, 'prewarm');
let failed = 0;
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.tex')).sort()) {
  const kind = file.startsWith('letter') ? 'letter' : 'cv';
  const started = Date.now();
  const result = await compile(config, { kind, body: fs.readFileSync(path.join(dir, file), 'utf8') });
  if (result.ok) {
    console.log(`[prewarm] ${file}: ok (${Date.now() - started} ms, ${Buffer.from(result.pdf, 'base64').length} bytes)`);
  } else {
    failed++;
    console.error(`[prewarm] ${file}: ${result.code} ${result.message}\n${result.log ?? ''}`);
  }
}
process.exit(failed ? 1 : 0);
