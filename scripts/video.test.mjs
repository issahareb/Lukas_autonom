// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractVideoFrames } from "../artifacts/api-server/src/lib/video-frames.ts";

test("video extraction: explicit, PATH, missing, invalid and recovered", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "lukas frames "));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const restore = { ...process.env };
  t.after(() => {
    process.env = restore;
  });
  const result = () => extractVideoFrames("AA==", "sample.mp4");
  process.env.FFMPEG_BIN = "";
  process.env.PATH = ":.:relative";
  assert.match((await result()).reason, /FFmpeg fehlt/);
  const bad = join(temp, "not executable");
  writeFileSync(bad, "", { mode: 0o600 });
  for (const candidate of ["ffmpeg", temp, bad, join(temp, "missing")]) {
    process.env.FFMPEG_BIN = candidate;
    assert.match((await result()).reason, /FFMPEG_BIN/);
  }
  if (restore.LUKAS_TEST_VIDEO !== "1") {
    t.diagnostic(
      "Use LUKAS_TEST_VIDEO=1 to also require a real FFmpeg round trip",
    );
    return;
  }
  const ffmpeg =
    restore.FFMPEG_BIN ||
    execFileSync("/bin/sh", ["-c", "command -v ffmpeg"], {
      env: restore,
      encoding: "utf8",
    }).trim();
  const clip = join(temp, "sample.mp4");
  execFileSync(
    ffmpeg,
    [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=128x72:rate=12",
      "-t",
      "3",
      "-c:v",
      "mpeg4",
      clip,
    ],
    { timeout: 20000 },
  );
  const data = readFileSync(clip).toString("base64");
  const bin = join(temp, "ffmpeg");
  symlinkSync(ffmpeg, bin);
  for (const explicit of [true, false]) {
    process.env.FFMPEG_BIN = explicit ? bin : " ";
    process.env.PATH = explicit ? "" : temp;
    const value = await extractVideoFrames(data, "video test.mp4");
    assert.equal(value.ok, true, value.reason);
    assert.equal(value.durationSeconds, 3);
    assert.equal(value.frames.length, 8);
    assert.equal(new Set(value.frames).size, 8);
    for (const frame of value.frames) {
      const buf = Buffer.from(frame, "base64");
      assert.equal(buf.readUInt16BE(), 0xffd8);
      assert.equal(buf.readUInt16BE(buf.length - 2), 0xffd9);
    }
  }
  assert.equal((await result()).ok, false);
});
