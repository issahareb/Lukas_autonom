// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewVideo, videoAllowance } from "../artifacts/api-server/src/lib/video-review.ts";
import { exportMp3, resolveFfmpeg, withDecodedVideo } from "../artifacts/api-server/src/lib/video-frames.ts";

test("video extraction: explicit, PATH, missing, invalid and recovered", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "lukas frames "));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const restore = { ...process.env };
  t.after(() => {
    process.env.PATH = restore.PATH;
    if (restore.FFMPEG_BIN === undefined) delete process.env.FFMPEG_BIN;
    else process.env.FFMPEG_BIN = restore.FFMPEG_BIN;
  });
  const signal = new AbortController().signal;
  const result = () => withDecodedVideo("AA==", signal, async () => assert.fail());
  process.env.FFMPEG_BIN = "";
  process.env.PATH = ":.:relative";
  await assert.rejects(result, /FFmpeg fehlt/);
  const bad = join(temp, "not executable");
  writeFileSync(bad, "", { mode: 0o600 });
  for (const candidate of ["ffmpeg", temp, bad, join(temp, "missing")]) {
    process.env.FFMPEG_BIN = candidate;
    await assert.rejects(result, /FFMPEG_BIN/);
  }
  if (restore.LUKAS_TEST_VIDEO !== "1") {
    t.diagnostic("Use LUKAS_TEST_VIDEO=1 to also require a real FFmpeg round trip");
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
  process.env.FFMPEG_BIN = ffmpeg;
  await assert.rejects(exportMp3(data, signal), { code: "audio" });
  const bin = join(temp, "ffmpeg");
  symlinkSync(ffmpeg, bin);
  for (const explicit of [true, false]) {
    process.env.FFMPEG_BIN = explicit ? bin : " ";
    process.env.PATH = explicit ? "" : temp;
    let stale;
    await withDecodedVideo(data, signal, async (value) => {
      assert.equal(value.frameCount, 36);
      assert.equal(value.audio.length, 0);
      assert.deepEqual(
        value.sheets.map((s) => s.times.length),
        [16, 16, 4],
      );
      for (const sheet of value.sheets) {
        const buf = Buffer.from(await sheet.jpeg(), "base64");
        assert.equal(buf.readUInt16BE(), 0xffd8);
        assert.equal(buf.readUInt16BE(buf.length - 2), 0xffd9);
        stale = sheet.jpeg;
      }
    });
    await assert.rejects(stale, /ENOENT/);
  }
  await assert.rejects(result, { code: "invalid" });
});

function reviewFixture() {
  const controller = new AbortController();
  const route = { provider: "local", model: "fixture", profile: "vision", reason: "test" };
  const reports = [],
    requests = [];
  const clip = {
    frameCount: 2,
    sheets: [{ times: [0, 0.25], jpeg: async () => "YQ==" }],
    audio: [{ track: 3, start: 0, samples: 12000, channels: 1, wav: async () => "Yg==" }],
  };
  const opt = {
    route,
    signal: controller.signal,
    question: "Observe",
    canContinue: () => true,
    progress: (v) => reports.push(v),
    record: () => {},
    request: async (input) => {
      requests.push(input);
      return {
        route: input.route,
        finishReason: "stop",
        toolCalls: [],
        sentImage: input.videoReview === "frames",
        content: input.videoReview === "audio" ? "Quiet" : '{"1":"blue","2":"="}',
      };
    },
  };
  return { clip, opt, requests, reports, controller };
}

test("video review never accepts gaps, wrong frame numbers, truncation or a missing image", async () => {
  for (const bad of [
    { content: '{"1":"blue"}' },
    { content: '{"1":"blue","3":"red"}' },
    { content: '{"1":"=","2":"red"}' },
    { content: '{"1":"blue","2":""}' },
    { content: "not json" },
    { kontextVoll: true },
    { finishReason: "length" },
    { sentImage: false },
    { toolCalls: [{ name: "send" }] },
  ]) {
    const { clip, opt, reports } = reviewFixture();
    clip.audio = [];
    const good = opt.request;
    opt.request = async (input) => ({ ...(await good(input)), ...bad });
    await assert.rejects(reviewVideo(clip, opt), { code: "frames" });
    assert.equal(reports.at(-1).frames, 0);
  }
});
test("no track needs no audio request, multiple tracks stay separate and cancellation prevents the next call", async () => {
  const { clip, opt, requests } = reviewFixture();
  clip.audio = [];
  const silent = await reviewVideo(clip, opt);
  assert.match(JSON.parse(silent.evidence).audio, /No audio stream/);
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(silent.evidence).frames, [[1, 2, 0, 0.25, "blue"]]);
  const multi = reviewFixture();
  multi.clip.audio.push({ ...multi.clip.audio[0], track: 4 });
  const evidence = JSON.parse((await reviewVideo(multi.clip, multi.opt)).evidence);
  assert.deepEqual(
    evidence.audio.map((a) => a.track),
    [3, 4],
  );
  const cancelled = reviewFixture();
  cancelled.opt.record = () => cancelled.controller.abort();
  await assert.rejects(reviewVideo(cancelled.clip, cancelled.opt), { name: "AbortError" });
  assert.equal(cancelled.requests.length, 1);
  const limited = reviewFixture();
  limited.opt.canContinue = () => !limited.requests.length;
  await assert.rejects(reviewVideo(limited.clip, limited.opt), { code: "budget" });
  assert.equal(limited.requests.length, 1);
});
test("audio rejection never sends video to a fallback provider or implies a silent recording", async () => {
  const { clip, opt, requests } = reviewFixture();
  opt.route.provider = "anthropic";
  await assert.rejects(reviewVideo(clip, opt), { code: "audio" });
  assert.equal(requests.length, 0);
  opt.route.provider = "local";
  opt.request = async () => {
    throw new Error("private provider response");
  };
  await assert.rejects(reviewVideo(clip, opt), { code: "audio", message: "audio" });
});

test("OpenAI transport keeps WAV and JPEG on the intended endpoints, without tools, storage or retries", async (t) => {
  const original = globalThis.fetch;
  const env = { ...process.env };
  t.after(() => {
    globalThis.fetch = original;
    process.env = env;
  });
  // No real key, SDK request or external URL can reach the network.
  process.env = { PATH: env.PATH, TMPDIR: env.TMPDIR, NODE_ENV: "test", LOG_LEVEL: "silent" };
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "fixture";
  process.env.LUKAS_MAX_OUTPUT_TOKENS_VISION = "512";
  process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "http://127.0.0.1:39101/v1";
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (calls.length > 2) return Response.json({ error: { message: "private data" } }, { status: 500 });
    if (calls.length === 1)
      return Response.json({
        id: "chatcmpl_test",
        model: "gpt-audio-mini",
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Music" } }],
        usage: { prompt_tokens: 120, completion_tokens: 10 },
      });
    return Response.json({
      id: "resp_test",
      model: "gpt-4.1",
      status: "completed",
      object: "response",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: '{"1":"blue","2":"red"}' }],
        },
      ],
      usage: { input_tokens: 100, output_tokens: 8 },
    });
  };
  const { callLukasModel } = await import("../lib/lukas-core/src/model/model-client.ts");
  const { clip, opt } = reviewFixture();
  Object.assign(opt.route, { provider: "openai", model: "gpt-4.1" });
  opt.request = callLukasModel;
  const result = await reviewVideo(clip, opt);
  assert.match(result.evidence, /Music/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.body.store === false && !c.body.tools));
  assert.equal(calls[0].url, "http://127.0.0.1:39101/v1/chat/completions");
  assert.equal(calls[0].body.model, "gpt-audio-mini");
  assert.equal(calls[0].body.max_completion_tokens, 512);
  assert.equal(calls[1].body.max_output_tokens, 512);
  assert.deepEqual(calls[0].body.messages.at(-1).content.at(-1).input_audio, { data: "Yg==", format: "wav" });
  assert.equal(calls[1].url, "http://127.0.0.1:39101/v1/responses");
  assert.equal(calls[1].body.input.at(-1).content.at(-1).image_url, "data:image/jpeg;base64,YQ==");
  await assert.rejects(reviewVideo(clip, opt), { code: "audio" });
  assert.equal(calls.length, 3, "provider errors must not trigger retries");
});

test(
  "real VFR, duplicate cells, single-frame flashes and two soundtracks keep their position",
  {
    skip: process.env.LUKAS_TEST_VIDEO !== "1",
  },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "lukas vfr "));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "two tracks.mov");
    const ffmpeg = process.env.FFMPEG_BIN || "ffmpeg";
    execFileSync(
      ffmpeg,
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=128x72:r=10:d=2.0",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=16.25",
        "-itsoffset",
        "0.3",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo:d=1.25",
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-map",
        "2:a",
        "-vf",
        "drawbox=w=iw:h=ih:c=white:t=fill:enable='eq(n,7)+eq(n,19)',select='not(between(n,8,10))'",
        "-fps_mode",
        "passthrough",
        "-c:v",
        "mpeg4",
        "-c:a",
        "pcm_s16le",
        file,
      ],
      { timeout: 20000 },
    );
    let stale;
    await withDecodedVideo(
      readFileSync(file).toString("base64"),
      new AbortController().signal,
      async (clip) => {
        const stamps = clip.sheets.flatMap((s) => s.times);
        assert.deepEqual(
          stamps,
          Array.from({ length: 17 }, (_, i) => (i < 8 ? i : i + 3) / 10),
        );
        const cells = [];
        for (const sheet of clip.sheets) {
          const pixels = execFileSync(
            ffmpeg,
            ["-loglevel", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"],
            { input: Buffer.from(await sheet.jpeg(), "base64"), maxBuffer: 2 * 1024 * 1024, timeout: 10000 },
          );
          for (let i = 0; i < sheet.times.length; i++)
            cells.push(pixels[(Math.floor(i / 4) * 216 + 108) * 1536 + (i % 4) * 384 + 192] > 128);
        }
        assert.deepEqual(
          cells,
          stamps.map((_, i) => i === 7 || i === 16),
        );
        assert.deepEqual(
          clip.audio.map((a) => [a.start, a.channels, a.samples]),
          [
            [0, 1, 360000],
            [0.3, 2, 30000],
            [15, 1, 30000],
          ],
        );
        assert.ok(
          Buffer.from(await clip.audio[1].wav(), "base64")
            .subarray(44)
            .every((v) => v === 0),
        );
        stale = clip.audio[2].wav;
      },
    );
    await assert.rejects(stale, /ENOENT/);
  },
);

test("per-turn request cap covers every attachment and refuses an unaffordable clip before the first call", async () => {
  for (const limit of ["0", "-1", "bad", "1", "1.5"]) {
    const { clip, opt, requests } = reviewFixture();
    opt.reserve = videoAllowance(limit);
    await assert.rejects(reviewVideo(clip, opt), { code: "budget" });
    assert.equal(requests.length, 0);
  }
  const { clip, opt, requests } = reviewFixture();
  opt.reserve = videoAllowance("3");
  await reviewVideo(clip, opt);
  await assert.rejects(reviewVideo(clip, opt), { code: "budget" });
  assert.equal(requests.length, 2);
});

test("MP3 export from an uploaded video needs no server key, shell or model", {
  skip: process.env.LUKAS_TEST_VIDEO !== "1",
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lukas mp3 "));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir, "upload.mov");
  const ffmpeg = resolveFfmpeg();
  assert.ok(ffmpeg);
  execFileSync(ffmpeg, ["-loglevel","error","-f","lavfi","-i","color=s=128x72:d=1",
    "-f","lavfi","-i","anullsrc=r=44100:cl=stereo:d=1","-c:v","mpeg4","-c:a","pcm_s16le",file]);
  const source = readFileSync(file);
  const signal = new AbortController().signal;
  async function* chunks() { yield source.subarray(0, 1000); yield source.subarray(1000); }
  const audio = await exportMp3(chunks(), signal);
  assert.ok(audio.length > 20000);
  assert.equal(audio.subarray(0,3).toString(), "ID3");
  assert.deepEqual(await exportMp3(source.toString("base64"),signal),audio);
  execFileSync(ffmpeg, ["-v","error","-xerror","-f","mp3","-i","pipe:0","-f","null","-"], {input:audio});
  await assert.rejects(exportMp3("AA==",signal), {code:"audio"});
  await assert.rejects(exportMp3(source.toString("base64"), AbortSignal.abort()), {name:"AbortError"});
});
