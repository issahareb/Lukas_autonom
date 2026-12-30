// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cutFilm, speechSamples } from "../artifacts/api-server/src/lib/motion-cut.ts";
import { composeSound } from "../artifacts/api-server/src/lib/motion-sound.ts";

test("frames, voice and sound become one playable film that names its maker", { skip: process.env.LUKAS_TEST_VIDEO !== "1" && "Use LUKAS_TEST_VIDEO=1 with FFmpeg" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lukas-cut-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  const ffmpeg = (...args) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", ...args], { maxBuffer: 64 << 20 });
  // 75 frames, each with its own grey value, so that order and number can be checked.
  ffmpeg("-f", "lavfi", "-i", "color=black:s=180x320:r=30:d=2.5,format=yuvj420p,geq=lum='40+2*N':cb=128:cr=128", "-q:v", "2", join(dir, "in-%03d.jpg"));
  const frame = (i) => readFileSync(join(dir, `in-${String(i + 1).padStart(3, "0")}.jpg`));
  const spoken = await speechSamples(dir, 0, ffmpeg("-f", "lavfi", "-i", "sine=f=300:d=1.2", "-f", "mp3", "pipe:1"), 1, signal);
  assert.ok(spoken.length > 40_000 && spoken.length <= 48_000 * 1.05, `a line that is a little long is fitted into its scene (${spoken.length})`);
  const sound = await composeSound({ mood: "calm", tempo: 90, cues: [{ at: 1, kind: "hit" }] }, 2.5, [{ at: 0.5, samples: spoken }], signal);
  const asked = [], steps = [];
  const shoot = async (from, to) => { asked.push([from, to]); return Array.from({ length: to - from }, (_, i) => frame(from + i)); };
  const settings = { dir, width: 180, height: 320, fps: 30, frames: 75, sound, title: "Test = title; #1", credit: "AI-generated. Cut: L.U.K.A.S.", signal, progress: (part) => steps.push(part) };
  const film = await cutFilm({ ...settings, shoot });
  assert.deepEqual(asked, [[0, 30], [30, 60], [60, 75]]);
  assert.equal(steps.at(-1), 1);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", film.path], { encoding: "utf8" }));
  const [video, audio] = ["video", "audio"].map((type) => probe.streams.find((s) => s.codec_type === type));
  assert.deepEqual([video.codec_name, video.width, video.height, video.pix_fmt, +video.nb_read_frames], ["h264", 180, 320, "yuv420p", 75]);
  assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate], ["aac", 2, "48000"]);
  assert.ok(Math.abs(probe.format.duration - 2.5) < 0.1);
  assert.equal(probe.format.tags.artist, "L.U.K.A.S.");
  assert.equal(probe.format.tags.title, "Test = title; #1");
  assert.match(probe.format.tags.comment, /AI-generated/);
  assert.equal(+probe.format.size, film.size);
  const head = readFileSync(film.path).subarray(0, 1 << 20).toString("latin1");
  assert.ok(head.indexOf("moov") < head.indexOf("mdat"), "playback starts before the whole file is there");
  const grey = ffmpeg("-i", film.path, "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "pipe:1");
  assert.equal(grey.length, 75);
  for (let i = 5; i < 75; i += 5) assert.ok(grey[i] > grey[i - 5], `frame ${i} stands in its place`);
  // The camera fails or somebody stops: no half film.
  await assert.rejects(cutFilm({ ...settings, shoot: async (from, to) => { if (from) throw new Error("camera gone"); return shoot(from, to); } }), /camera gone/);
  const stop = new AbortController();
  await assert.rejects(cutFilm({ ...settings, signal: stop.signal, shoot: async (from, to) => { if (from) stop.abort(); return shoot(from, to); } }));
});
