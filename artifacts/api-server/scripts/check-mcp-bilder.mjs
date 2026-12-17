// MCP-Bilder landen als Bild in der Ablage (mit richtigem Typ), nicht als "[image]".
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(process.cwd(), '.mcp-bilder-check-'));
const out = join(dir, 'entry.mjs');
await build({ stdin: { contents: 'export { merkeBild, nimmBilder } from "./src/lib/bildablage";', resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out });
try {
  const { merkeBild, nimmBilder } = await import(out);
  merkeBild(7, 'Bild von workspace/read_image', 'iVBORw0KGgo=', 'image/png');
  merkeBild(8, 'Screenshot', '/9j/4AAQ');
  merkeBild(9, 'unbekannt', 'AAAA', 'image/x-icon');
  assert.equal(nimmBilder(7)[0].datenUrl, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(nimmBilder(8)[0].datenUrl, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(nimmBilder(9)[0].datenUrl, 'data:image/jpeg;base64,AAAA');
  assert.deepEqual(nimmBilder(7), []);
  console.log('check-mcp-bilder: ok');
} finally { rmSync(dir, { recursive: true, force: true }); }
