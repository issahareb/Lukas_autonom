// SPDX-License-Identifier: AGPL-3.0-only
import { pathToFileURL } from 'node:url';
import { reserve } from './credits.mjs';
import { fixture, reference, wav } from './fixture.mjs';

const endpoint = 'https://tts.eu.assemblyai.com/v1/speech';

async function readWav(response) {
  if (!response.ok || !/^audio\/(?:x-)?wav\b/i.test(response.headers.get('content-type') ?? ''))
    throw new Error('Speech request failed');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 4000000) throw new Error('Speech response too large');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (size <= 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WAVE' || !bytes.includes(Buffer.from('data')))
    throw new Error('Invalid speech response');
  return bytes;
}

// Fixed text and catalog voice only. No user text, prompt, voice clone or arbitrary destination.
export async function synthesizeSynthetic({ env = process.env, request = fetch, local = fixture } = {}) {
  const start = performance.now();
  const characters = [...reference].length;
  const hold = reserve(env, 'tts', characters);
  if (hold) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await request(endpoint, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { Authorization: env.ASSEMBLYAI_API_KEY.trim(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: reference, language: 'german', voice_id: 'aai-montgomery',
          model_id: 'assemblyai-tts-1-1', container: 'wav', stream: false }),
      });
      const audio = await readWav(response);
      return { provider: 'assemblyai', audio, characters, estimatedUsd: characters * 15 / 1000000,
        elapsedMs: performance.now() - start, fallback: false };
    } catch {
      // Preserve the reservation even on an ambiguous failure. No remote retry.
    } finally { clearTimeout(timeout); controller.abort(); }
  }
  return { provider: 'espeak-ng', audio: wav(local()), characters, estimatedUsd: hold ? null : 0,
    elapsedMs: performance.now() - start, fallback: Boolean(hold) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { audio, ...report } = await synthesizeSynthetic();
    console.error(JSON.stringify(report));
    if (!process.stdout.isTTY) process.stdout.write(audio);
  } catch {
    console.error('Synthetic speech unavailable');
    process.exitCode = 1;
  }
}
