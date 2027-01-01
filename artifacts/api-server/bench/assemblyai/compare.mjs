// SPDX-License-Identifier: AGPL-3.0-only
import { pathToFileURL } from 'node:url';
import { transcribeSynthetic } from './provider.mjs';
import { reference } from './fixture.mjs';

export function wordErrorRate(expected, actual) {
  const tokenize = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const a = tokenize(expected), b = tokenize(actual);
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const word of a) {
    const next = [row[0] + 1];
    b.forEach((value, j) => next.push(Math.min(
      row[j] + Number(value !== word), row[j + 1] + 1, next[j] + 1,
    )));
    row = next;
  }
  return row[b.length] / Math.max(1, a.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'offline';
  try {
    const result = await transcribeSynthetic(mode, turn => console.log(JSON.stringify(turn)));
    console.log(JSON.stringify({
      mode, ...result, wordErrorRate: wordErrorRate(reference, result.text),
      speakers: new Set(result.segments.map(s => s.speaker).filter(Boolean)).size,
      // Session duration differs from audio duration. No inferred bill after failed requests.
      estimatedUsd: result.fallback ? null : result.provider === 'whisper-cli' ? 0
        : mode === 'stream' ? (result.sessionSeconds ?? result.elapsedMs / 1000) * 0.42 / 3600 : result.audioMs * 0.17 / 3600000,
    }));
  } catch {
    console.error('Synthetic transcription unavailable. Check mode and local speech dependencies.');
    process.exitCode = 1;
  }
}
