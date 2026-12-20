// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libVideoFramesMessages as localizedCopy } from "../locales/de";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { accessSync, constants, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { logger } from "./logger";

const execFileAsync = promisify(execFile);

/*
 * Breaking down videos into single images so Lukas can still "watch" them. Background: the Chat
 * Completions API doesn't have video input — but it does have image input. So instead of rejecting a
 * video as "unapplicable," we pull out equally distributed frames and send them as pictures, which
 * is the usual way to cover exactly what you want to know about a short clip (what to see, what's
 * roughly happening). Boundaries that have to be honest: sound is NOT evaluated, and between two
 * frames something can happen that no one sees, so the caller tells the model that it sees still
 * images, not video.
 */

const MAX_FRAMES = 8;
const FRAME_WIDTH = 768; // is sufficient for vision, keeps the token costs within limits

export type VideoFramesResult =
  | { ok: true; frames: string[]; durationSeconds: number | null } // Base64-JPEGs
  | { ok: false; reason: string };

// Operator configuration only. Skip relative and empty PATH entries. An
// explicit but invalid override must never execute some other program.
function executable(candidate: string): boolean {
  if (!path.isAbsolute(candidate)) return false;
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveFfmpeg(): string | null {
  const configured = process.env.FFMPEG_BIN?.trim();
  if (configured) return executable(configured) ? configured : null;
  const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    if (executable(candidate)) return candidate;
  }
  return null;
}

async function probeDuration(binary: string, file: string): Promise<number | null> {
  // FFmpeg prints the duration to stderr when run without an output.
  try {
    await execFileAsync(binary, ["-i", file], { timeout: 20000 });
    return null;
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? "";
    const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
}

export async function extractVideoFrames(
  videoBase64: string,
  filename: string,
): Promise<VideoFramesResult> {
  const binary = resolveFfmpeg();
  if (!binary) {
    return {
      ok: false,
      reason: process.env.FFMPEG_BIN?.trim()
        ? localizedCopy.invalidFfmpegPath
        : localizedCopy.missingFfmpeg,
    };
  }

  const dir = await mkdtemp(path.join(tmpdir(), "lukas-video-"));
  const ext = path.extname(filename) || ".mp4";
  const input = path.join(dir, `in${ext}`);

  try {
    await writeFile(input, Buffer.from(videoBase64, "base64"));
    const duration = await probeDuration(binary, input);

    // Without known duration (e.g. broken metadata) fall back to 1 frame/second and cap hard.
    const fps =
      duration && duration > 0
        ? Math.min(MAX_FRAMES / duration, 4)
        : 1;

    await execFileAsync(
      binary,
      [
        "-i", input,
        "-vf", `fps=${fps.toFixed(4)},scale=${FRAME_WIDTH}:-2`,
        "-frames:v", String(MAX_FRAMES),
        "-q:v", "4",
        path.join(dir, "frame-%02d.jpg"),
      ],
      { timeout: 60000, maxBuffer: 32 * 1024 * 1024 },
    );

    const files = (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort();
    const frames: string[] = [];
    for (const f of files.slice(0, MAX_FRAMES)) {
      frames.push((await readFile(path.join(dir, f))).toString("base64"));
    }
    if (frames.length === 0) {
      return {
        ok: false,
        reason: localizedCopy.reasonExtractVideoFfmpegRanThroughButDid(`${filename}`),
      };
    }
    return { ok: true, frames, durationSeconds: duration };
  } catch (err) {
    // The reason has to be passed through to the top. Before that, he only ended up in the log, and
    // Lukas had to guess in the chat why he does not see anything.
    const stderr = (err as { stderr?: string }).stderr ?? "";
    const detail = stderr.trim().split("\n").slice(-3).join(" ").slice(0, 400);
    logger.warn({ err, filename, binary }, "Video frame extraction failed");
    return {
      ok: false,
      reason:
        localizedCopy.reasonExtractVideoFfmpegFailedDisassembling(`${binary}`, `${filename}`) +
        (detail || (err as Error).message),
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
