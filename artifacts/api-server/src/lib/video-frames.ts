// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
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

/*
 * Where is ffmpeg? 'ffmpeg-static' does not export any code, but only a path that it assembles from
 * __dirname. In the build, esbuild also includes this module, and __dirname then points to dist/
 * instead of node_modules/ffmpeg-static/ -- so the path points to the void, while it is local
 * (unbuilt). That is why frame extraction has quietly failed in production and worked locally.
 * build.mjs now keeps 'ffmpeg-static' externally so that the path is right again. Nevertheless, it
 * is checked here instead of trusted, and there are two ways out: FFMPEG_BIN as an explicit override
 * and a ffmpeg from the PATH.
 */
let cachedBinary: string | null | undefined;

function findOnPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveFfmpeg(): string | null {
  if (cachedBinary !== undefined) return cachedBinary;

  for (const candidate of [process.env.FFMPEG_BIN?.trim(), ffmpegPath]) {
    if (candidate && existsSync(candidate)) {
      cachedBinary = candidate;
      logger.info({ ffmpeg: candidate }, "ffmpeg found");
      return cachedBinary;
    }
  }

  cachedBinary = findOnPath("ffmpeg");
  if (cachedBinary) logger.info({ ffmpeg: cachedBinary }, "ffmpeg from PATH");
  else logger.error({ ffmpegStaticPath: ffmpegPath }, "ffmpeg nowhere found");
  return cachedBinary;
}

async function probeDuration(binary: string, file: string): Promise<number | null> {
  // ffprobe is not included in ffmpeg-static — therefore, read duration from the ffmpEG output.
  // ffmpec ends here with error code (no output specified), this is expected and not a problem.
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
      reason:
        "ffmpeg ist auf dem Server nicht auffindbar (weder über ffmpeg-static, " +
        "noch über FFMPEG_BIN, noch im PATH). Ohne ffmpeg lässt sich kein Video " +
        "in Einzelbilder zerlegen.",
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
        reason: `ffmpeg lief durch, hat aus "${filename}" aber kein einziges Bild erzeugt — die Datei enthält vermutlich keine auswertbare Videospur.`,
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
        `ffmpeg (${binary}) ist beim Zerlegen von "${filename}" gescheitert: ` +
        (detail || (err as Error).message),
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
