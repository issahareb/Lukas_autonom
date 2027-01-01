// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lines = [
  ['de+m3', 'Guten Morgen Lukas. Wann fährt der nächste Zug nach Essen?'],
  ['de+f4', 'Der nächste Zug fährt um neun Uhr von Gleis sieben.'],
];
export const reference = lines.map(([, line]) => line).join(' ');

// Only used by the isolated benchmark process. Never pass credentials to children.
function run(tool, args, input, cwd) {
  const result = spawnSync(tool, args, {
    input, cwd, env: { PATH: process.env.PATH }, timeout: 60000, maxBuffer: 2000000,
  });
  if (result.status !== 0) throw new Error('Local speech tool unavailable: ' + tool);
  return result.stdout;
}

export function fixture() {
  const samples = lines.map(([voice, line]) => {
    const speech = run('espeak-ng', ['--stdout', '-v', voice, '-s', '145', line]);
    return run('ffmpeg', ['-v', 'error', '-f', 'wav', '-i', 'pipe:0', '-ac', '1',
      '-ar', '16000', '-f', 's16le', 'pipe:1'], speech);
  });
  const raw = Buffer.concat([samples[0], Buffer.alloc(32000), samples[1], Buffer.alloc(32000)]);
  if (raw.length > 30 * 32000 || samples.some(s => s.length < 3200)) throw new Error('Invalid fixture');
  return Buffer.concat([raw, Buffer.alloc((3200 - raw.length % 3200) % 3200)]);
}

export function wav(pcm) {
  const header = Buffer.from('524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000', 'hex');
  header.writeUInt32LE(pcm.length + 36, 4);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function whisper(pcm, model) {
  if (!model) throw new Error('Local fallback requires WHISPER_MODEL');
  const cwd = await mkdtemp(join(tmpdir(), 'lukas-synthetic-'));
  try {
    await writeFile(join(cwd, 'speech.wav'), wav(pcm), { mode: 0o600 });
    run('whisper-cli', ['-m', model, '-t', '2', '-l', 'de', '-f', 'speech.wav', '-otxt', '-of', 'result'], undefined, cwd);
    const text = (await readFile(join(cwd, 'result.txt'), 'utf8')).trim();
    if (!text) throw new Error('Empty local transcript');
    return { text, segments: [] };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
