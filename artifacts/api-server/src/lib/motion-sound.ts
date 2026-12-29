// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Music and sounds for a motion video, calculated here. No library, no licence question: chords,
 * bass and a soft beat follow the mood of the script, single sounds sit on its cues. Where the voice
 * speaks, the music steps back. Works in slices so that the server keeps answering.
 */
import type { Sound } from "./motion-script";

export const RATE = 48_000;
export type Speech = { at: number; samples: Float32Array };

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** Chords as MIDI notes, one per bar. */
const CHORDS: Record<Sound["mood"], number[][]> = {
  warm: [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 67]],
  bright: [[60, 64, 67, 71], [55, 59, 62, 67], [57, 60, 64, 67], [53, 57, 60, 69]],
  driving: [[57, 60, 64, 69], [57, 60, 65, 69], [55, 59, 62, 67], [52, 55, 59, 64]],
  calm: [[53, 60, 64, 67], [52, 59, 62, 67], [50, 57, 60, 65], [48, 55, 59, 64]],
};
const BEAT: Record<Sound["mood"], number> = { warm: 0.5, bright: 0.7, driving: 1, calm: 0 };

/** Interleaved stereo, 16 bit. */
export async function composeSound(sound: Sound, seconds: number, voices: Speech[], signal?: AbortSignal): Promise<Buffer> {
  const total = Math.round(seconds * RATE), left = new Float32Array(total), right = new Float32Array(total);
  const beat = 60 / sound.tempo, bar = beat * 4, chords = CHORDS[sound.mood], drums = BEAT[sound.mood];
  // The same sequence for the same script. Math.random would make a repeated cut sound different.
  let seed = 7919;
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  let low = 0, hiss = 0;
  for (let from = 0; from < total; from += RATE / 2) {
    signal?.throwIfAborted();
    await new Promise((resolve) => setImmediate(resolve));
    for (let i = from; i < Math.min(total, from + RATE / 2); i++) {
      const t = i / RATE, inBar = t % bar, chord = chords[Math.floor(t / bar) % chords.length];
      const swell = Math.min(1, inBar / 0.35) * Math.min(1, (bar - inBar) / 0.25);
      let l = 0, r = 0;
      for (let n = 0; n < chord.length; n++) {
        const f = hz(chord[n]), phase = 2 * Math.PI * f * t;
        // Two slightly detuned voices per note, one on each side, give the width.
        l += Math.sin(phase * 0.9985) + 0.28 * Math.sin(phase * 1.997);
        r += Math.sin(phase * 1.0015) + 0.28 * Math.sin(phase * 2.003);
      }
      l *= 0.05 * swell; r *= 0.05 * swell;
      const bass = Math.sin(2 * Math.PI * hz(chord[0] - 24) * t) * 0.11 * swell;
      l += bass; r += bass;
      const eighth = t % (beat / 2), step = Math.floor(t / (beat / 2));
      const pluck = Math.sin(2 * Math.PI * hz(chord[step % chord.length] + 12) * t) * Math.exp(-eighth * 9) * 0.05 * (0.4 + drums);
      l += pluck * (step % 2 ? 0.5 : 1); r += pluck * (step % 2 ? 1 : 0.5);
      if (drums && t >= bar) {
        const kick = t % (beat * 2);
        const thump = Math.sin(2 * Math.PI * (46 * kick + 7 * (1 - Math.exp(-kick * 32)))) * Math.exp(-kick * 11) * 0.3 * drums;
        const white = noise();
        hiss = white - low; low += 0.35 * (white - low);
        const off = (t + beat / 2) % beat, hat = hiss * Math.exp(-off * 60) * 0.05 * drums;
        l += thump + hat; r += thump + hat;
      }
      // Fade in quickly, leave softly.
      const edge = Math.min(1, t / 0.25) * Math.min(1, (seconds - t) / 1.6);
      left[i] = l * edge; right[i] = r * edge;
    }
  }
  const spoken = new Float32Array(total);
  for (const { at, samples } of voices) {
    const start = Math.round(at * RATE);
    for (let i = 0; i < samples.length && start + i < total; i++) spoken[start + i] += samples[i];
  }
  // The music steps back a moment before the voice and returns after it.
  const speaking = voices.map(({ at, samples }) => [at - 0.12, at + samples.length / RATE + 0.25]);
  let gain = 1;
  for (let i = 0; i < total; i++) {
    const t = i / RATE, want = speaking.some(([a, b]) => t >= a && t <= b) ? 0.38 : 1;
    gain += (want - gain) * (want < gain ? 0.0006 : 0.00012);
    left[i] *= gain; right[i] *= gain;
  }
  for (const { at, kind } of sound.cues) cue(left, right, at, kind, noise);
  const out = Buffer.allocUnsafe(total * 4);
  for (let i = 0; i < total; i++) {
    out.writeInt16LE(Math.round(Math.tanh(left[i] * 1.5 + spoken[i] * 0.95) * 31_000), i * 4);
    out.writeInt16LE(Math.round(Math.tanh(right[i] * 1.5 + spoken[i] * 0.95) * 31_000), i * 4 + 2);
  }
  return out;
}

function cue(left: Float32Array, right: Float32Array, at: number, kind: Sound["cues"][number]["kind"], noise: () => number) {
  const length = { whoosh: 0.6, hit: 0.7, pop: 0.12, tick: 0.05, rise: 1.2 }[kind];
  // A whoosh peaks on its cue, a rise ends there. Everything else starts there.
  const start = Math.round((at - (kind === "whoosh" ? 0.3 : kind === "rise" ? length : 0)) * RATE);
  let band = 0, smooth = 0;
  for (let i = 0; i < length * RATE; i++) {
    const p = start + i, k = i / (length * RATE), t = i / RATE;
    if (p < 0 || p >= left.length) continue;
    let v = 0;
    if (kind === "whoosh") {
      const open = Math.sin(Math.PI * k) ** 2;
      smooth += (0.02 + 0.25 * open) * (noise() - smooth); band += 0.02 * (smooth - band);
      v = (smooth - band) * open * 0.55;
    } else if (kind === "rise") {
      smooth += (0.01 + 0.3 * k * k) * (noise() - smooth);
      v = smooth * k * k * 0.3 + Math.sin(2 * Math.PI * (180 * t + 190 * t * t)) * k * k * 0.05;
    } else if (kind === "hit") v = Math.sin(2 * Math.PI * (52 * t + 5 * (1 - Math.exp(-t * 40)))) * Math.exp(-t * 7) * 0.6 + noise() * Math.exp(-t * 60) * 0.12;
    else if (kind === "pop") v = Math.sin(2 * Math.PI * (420 * t + 900 * t * t * 4)) * Math.exp(-t * 38) * 0.3;
    else v = Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t * 110) * 0.16;
    const side = kind === "whoosh" ? k : 0.5;
    left[p] += v * (1.2 - side); right[p] += v * (0.2 + side);
  }
}
