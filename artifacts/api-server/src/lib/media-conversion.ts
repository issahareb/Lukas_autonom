// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { MAX_VIDEO_BYTES, mediaHeader } from "./media-capacity";
import { MediaError, type MediaInput } from "./media-source";
import { resolveFfmpeg } from "./video-frames";

const run = promisify(execFile);
const allowed = [
  "-v",
  "error",
  "-max_alloc",
  "134217728",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,mp3,flac,wav,aac",
  "-threads",
  "2",
];
export const targets = ["original", "mp3", "mp4", "m4a"] as const;
export type MediaTarget = (typeof targets)[number];
type Track = {
  codec_type: string;
  codec_name: string;
  duration?: string;
  width?: number;
  height?: number;
  nb_frames?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
};
type Probe = { streams?: Track[]; format?: { duration?: string; format_name?: string } };
const mime = { mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "video/mp4" };

function originalExtension(format: string, video: boolean, header: Buffer) {
  switch (format.split(",")[0]) {
    case "mov":
      return header.toString("ascii", 8, 12) === "qt  " ? "mov" : video ? "mp4" : "m4a";
    case "matroska":
      return header.includes("webm") ? "webm" : video ? "mkv" : "mka";
    case "avi":
      return "avi";
    case "mp3":
      return "mp3";
    case "wav":
      return "wav";
    case "ogg":
      return video ? "ogv" : "ogg";
    case "flac":
      return "flac";
    case "aac":
      return "aac";
    default:
      throw new MediaError("INVALID_MEDIA");
  }
}

export async function renderMedia(media: MediaInput, target: MediaTarget, signal: AbortSignal) {
  const input = typeof media === "string" ? media : media.video;
  const audioFile = typeof media === "string" ? undefined : media.audio;
  if (audioFile && (target !== "mp4" || dirname(audioFile) !== dirname(input)))
    throw new MediaError("INVALID_REQUEST");
  signal.throwIfAborted();
  if (!targets.includes(target)) throw new MediaError("INVALID_REQUEST");
  const binary = resolveFfmpeg();
  if (!binary) throw new MediaError("NO_ENCODER");
  const probe = join(dirname(realpathSync(binary)), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  const dir = dirname(input);
  const options = {
    signal,
    killSignal: "SIGKILL" as const,
    timeout: 15000,
    maxBuffer: 256 * 1024,
    cwd: dir,
    env: { LC_ALL: "C", SystemRoot: process.env.SystemRoot },
  };
  async function inspect(path: string) {
    const size = (await stat(path)).size;
    if (size > MAX_VIDEO_BYTES) throw new MediaError("MEDIA_LIMIT");
    if (!size) throw new MediaError("INVALID_MEDIA");
    const result = await run(
      probe,
      [
        ...allowed,
        "-show_entries",
        "stream=codec_type,codec_name,duration,width,height,nb_frames,channels:stream_disposition=attached_pic:format=duration,format_name",
        "-of",
        "json",
        "-i",
        path,
      ],
      options,
    );
    const info = JSON.parse(result.stdout) as Probe;
    const tracks = info.streams ?? [];
    const video = tracks.filter((t) => t.codec_type === "video" && !t.disposition?.attached_pic);
    const audio = tracks.filter((t) => t.codec_type === "audio");
    const duration = Number(info.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0 || (!video.length && !audio.length))
      throw new MediaError("INVALID_MEDIA");
    if (
      duration > 600.1 ||
      tracks.length > 12 ||
      video.length > 1 ||
      tracks.some(
        (t) =>
          Number(t.duration) > 600.1 ||
          (t.channels ?? 0) > 8 ||
          (t.width ?? 0) * (t.height ?? 0) > 16_777_216 ||
          (Number(t.nb_frames) > 36_000 && t.codec_type === "video"),
      )
    )
      throw new MediaError("MEDIA_LIMIT");
    return { duration, size, video: video[0], audio: audio[0], format: info.format?.format_name ?? "" };
  }
  try {
    const source = await inspect(input);
    if (audioFile) {
      const sound = await inspect(audioFile);
      if (!source.video || source.audio || !sound.audio || sound.video) throw new MediaError("INVALID_MEDIA");
      if (source.size + sound.size > MAX_VIDEO_BYTES) throw new MediaError("MEDIA_LIMIT");
      if (
        Math.abs(source.duration - sound.duration) > 0.5 ||
        Math.abs((Number(sound.audio.duration) || sound.duration) - source.duration) > 0.5
      )
        throw new MediaError("INCOMPLETE");
    }
    if (target === "original")
      return {
        path: input,
        size: source.size,
        mime: "application/octet-stream",
        ext: originalExtension(source.format, !!source.video, await mediaHeader(input)),
      };
    if (target === "mp4" && !source.video) throw new MediaError("NO_VIDEO");
    if (target !== "mp4" && !source.audio) throw new MediaError("NO_AUDIO");
    // Only server-defined filenames enter filesystem and encoder operations.
    const path =
      target === "mp3"
        ? join(dir, "export.mp3")
        : target === "mp4"
          ? join(dir, "export.mp4")
          : join(dir, "export.m4a");
    // Upper bounds are rejection thresholds. Never present a shortened file as a success.
    const optionsByFormat = {
      mp4: [
        "-map",
        "0:V:0",
        "-map",
        audioFile ? "1:a:0" : "0:a:0?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-vf",
        "scale=w='min(iw,1920)':h='min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
      ],
      mp3: ["-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-b:a", "192k"],
      m4a: ["-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
    };
    await run(
      binary,
      [
        "-nostdin",
        "-n",
        "-xerror",
        "-filter_threads",
        "2",
        ...allowed,
        "-i",
        input,
        ...(audioFile ? [...allowed, "-i", audioFile] : []),
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-sn",
        "-dn",
        ...optionsByFormat[target],
        "-ac",
        "2",
        "-ar",
        "44100",
        "-threads",
        "2",
        "-t",
        "601",
        "-fs",
        String(MAX_VIDEO_BYTES + 1),
        path,
      ],
      { ...options, timeout: 120_000 },
    );
    const result = await inspect(path);
    const expected = target === "mp4" ? source.duration : Number(source.audio.duration) || source.duration;
    if (
      Math.abs(result.duration - expected) > 0.5 ||
      (target === "mp4" &&
        (result.video?.codec_name !== "h264" ||
          ((!!source.audio || !!audioFile) && result.audio?.codec_name !== "aac") ||
          (audioFile && Math.abs(Number(result.audio?.duration) - expected) > 0.5))) ||
      (target !== "mp4" && (result.video || result.audio?.codec_name !== (target === "mp3" ? "mp3" : "aac")))
    )
      throw new MediaError("INCOMPLETE");
    return { path, size: result.size, mime: mime[target], ext: target };
  } catch (err) {
    if (err instanceof MediaError) throw err;
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new MediaError("NO_ENCODER");
    if ((err as { killed?: boolean }).killed) throw new MediaError("TIMEOUT");
    throw new MediaError("INVALID_MEDIA");
  }
}
