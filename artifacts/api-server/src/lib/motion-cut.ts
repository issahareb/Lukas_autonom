// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* The cut: pictures in order, sound underneath, one MP4 that every phone and every platform plays. */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { RATE } from "./motion-sound";
import { resolveFfmpeg } from "./video-frames";

const run = promisify(execFile);
const env = { LC_ALL: "C", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
const encoder = () => {
  const binary = resolveFfmpeg();
  if (!binary) throw new Error("FFmpeg missing");
  return binary;
};

/** A spoken sentence as samples. Longer than its place: a little faster, never cut off. */
export async function speechSamples(dir: string, index: number, audio: Buffer, room: number, signal: AbortSignal): Promise<Float32Array> {
  const input = join(dir, `voice-${index}.mp3`);
  await writeFile(input, audio, { mode: 0o600 });
  const decode = async (tempo: number) => {
    const { stdout } = await run(encoder(), ["-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-f", "mp3", "-i", input, "-vn", "-ac", "1", "-ar", String(RATE),
      ...(tempo > 1 ? ["-af", `atempo=${tempo.toFixed(3)}`] : []), "-t", "30", "-f", "s16le", "pipe:1"],
    { signal, killSignal: "SIGKILL", timeout: 30_000, maxBuffer: RATE * 2 * 31, encoding: "buffer", env });
    const samples = new Float32Array(Math.floor(stdout.length / 2));
    for (let i = 0; i < samples.length; i++) samples[i] = stdout.readInt16LE(i * 2) / 32768;
    return samples;
  };
  const samples = await decode(1), length = samples.length / RATE;
  return length > room ? decode(Math.min(1.25, length / room)) : samples;
}

export type CutOptions = {
  dir: string; width: number; height: number; fps: number; frames: number;
  sound: Buffer; title: string; credit: string; signal: AbortSignal;
  /** JPEG pictures from..to (exclusive), in order. */
  shoot: (from: number, to: number) => Promise<Buffer[]>;
  progress: (done: number) => void;
};

export async function cutFilm(o: CutOptions): Promise<{ path: string; size: number }> {
  const audio = join(o.dir, "sound.raw"), path = join(o.dir, "film.mp4");
  await writeFile(audio, o.sound, { mode: 0o600 });
  const child = spawn(encoder(), ["-v", "error", "-y", "-protocol_whitelist", "file,pipe",
    "-f", "image2pipe", "-framerate", String(o.fps), "-c:v", "mjpeg", "-i", "pipe:0",
    "-f", "s16le", "-ar", String(RATE), "-ac", "2", "-i", audio, "-map", "0:v", "-map", "1:a",
    "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-profile:v", "high", "-threads", "2", "-c:a", "aac", "-b:a", "160k",
    "-frames:v", String(o.frames), "-shortest", "-movflags", "+faststart",
    "-metadata", `title=${o.title}`, "-metadata", "artist=L.U.K.A.S.", "-metadata", `comment=${o.credit}`, path],
  { cwd: o.dir, env, stdio: ["pipe", "ignore", "pipe"], signal: o.signal, killSignal: "SIGKILL" });
  let trouble = "";
  child.stderr.on("data", (chunk: Buffer) => { trouble = (trouble + chunk).slice(-1500); });
  const finished = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`Encoder ended with ${code}: ${trouble.slice(-400)}`)));
  });
  finished.catch(() => {}); // Reported below. A broken pipe must not crash the process first.
  child.stdin.on("error", () => {});
  try {
    const block = Math.max(10, Math.round(o.fps));
    // Take the next block while the encoder works on this one.
    let next = o.shoot(0, Math.min(block, o.frames));
    for (let from = 0; from < o.frames; from += block) {
      const pictures = await next;
      const after = from + block;
      if (after < o.frames) { next = o.shoot(after, Math.min(after + block, o.frames)); next.catch(() => {}); }
      for (const picture of pictures) if (!child.stdin.write(picture)) await Promise.race([once(child.stdin, "drain"), finished]);
      o.progress(Math.min(1, after / o.frames));
    }
    child.stdin.end();
    await finished;
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }
  return { path, size: (await stat(path)).size };
}
