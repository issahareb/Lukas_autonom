// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Public-page fixtures contain no third-party media. Blank frames and a silent PCM track test the real encoders.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolate } from "./local-only.mjs";
import "tsx/esm";

isolate();
const { resolveMedia, publicLink, mediaLocation, hostedMediaLink } = await import("../../src/lib/media-source.ts");
const { renderMedia } = await import("../../src/lib/media-conversion.ts");
const url = "https://studio.example/demo";
const cdn = "https://v.tiktokcdn.com/test.mp4";
const signal = AbortSignal.timeout(60000);
async function inDirectory(fn) {
  const path = await mkdtemp(join(tmpdir(), "media-test-"));
  try {
    await fn(path);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}
const script = (id, obj) => '<script id="' + id + '">' + JSON.stringify(obj) + "</script>";
const yt = (format, extra = {}) =>
  "<script>var ytInitialPlayerResponse = " +
  JSON.stringify({
    playabilityStatus: { status: "OK" },
    videoDetails: { videoId: "abcdefghijk" },
    streamingData: { formats: [format] },
    ...extra,
  }) +
  ";var other=3;</script>";
const stream = "https://r1.googlevideo.com/videoplayback?demo=1";
const format = {
  url: stream,
  mimeType: 'video/mp4; codecs="avc1, mp4a"',
  audioQuality: "AUDIO_QUALITY_MEDIUM",
};
const tiktok = (fields) =>
  script("__UNIVERSAL_DATA_FOR_REHYDRATION__", {
    __DEFAULT_SCOPE__: {
      "webapp.video-detail": {
        statusCode: 0,
        itemInfo: { itemStruct: { id: "12345", video: { downloadAddr: cdn }, ...fields } },
      },
    },
  });
test("public page adapters only accept a usable, unprotected media object", () => {
  const youtube = new URL("https://www.youtube.com/watch?v=abcdefghijk");
  const tt = new URL("https://www.tiktok.com/@studio/video/12345");
  const ig = new URL("https://www.instagram.com/reel/12345/");
  assert.equal(mediaLocation(yt(format), youtube), stream);
  assert.equal(mediaLocation(tiktok({}), tt), cdn);
  assert.equal(
    mediaLocation(
      '<meta content="https://s.cdninstagram.com/a.mp4?x=1&amp;y=2" property="og:video:secure_url">',
      ig,
    ),
    "https://s.cdninstagram.com/a.mp4?x=1&y=2",
  );
  assert.equal(
    mediaLocation('<video controls><source src="/film.mp4"></video>', new URL(url)),
    "https://studio.example/film.mp4",
  );
  assert.equal(
    mediaLocation('<audio src="/voice.ogg"></audio>', new URL(url)),
    "https://studio.example/voice.ogg",
  );
  for (const [html, page, code = "PAGE_UNAVAILABLE"] of [
    [yt({ signatureCipher: "hidden" }), youtube, "NO_DIRECT_TRACK"],
    [yt({ ...format, drmFamilies: ["X"] }), youtube, "NO_DIRECT_TRACK"],
    [yt(format, { playabilityStatus: { status: "LOGIN_REQUIRED" } }), youtube, "PAGE_RESTRICTED"],
    [yt({ ...format, url: "https://other.example/stream" }), youtube, "NO_DIRECT_TRACK"],
    [yt(format, { videoDetails: { videoId: "wrong" } }), youtube],
    [tiktok({ id: "98765" }), tt],
    [tiktok({ privateItem: true }), tt],
    [tiktok({ video: { playAddr: cdn } }), tt],
    [tiktok({ item_control: { can_repost: true, can_download: false } }), tt],
    ['<video controlslist="nodownload" src="/v.mp4">', new URL(url)],
    ['<iframe src="/player">', new URL(url)],
    ["<script>alert(1)</script>", ig],
  ])
    assert.throws(() => mediaLocation(html, page), { code });
});
test("social posts bind the selected video to the provider and refuse restricted or unrelated content", async () => {
  const ig = new URL("https://www.instagram.com/reel/demo/");
  const x = new URL("https://x.com/demo/status/234");
  const file = "https://a.cdninstagram.com/post.mp4";
  const video = { "@type": "VideoObject", contentUrl: file };
  const ld = (value) => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>';
  assert.equal(mediaLocation(ld({video, url: ig.href}), ig), file);
  assert.equal(mediaLocation(ld({"@graph":[{url: ig.href, video}]}), ig), file);
  assert.equal(mediaLocation(yt(format).replace("var ytInitialPlayerResponse", 'window["ytInitialPlayerResponse"]'), new URL("https://youtube.com/watch?v=abcdefghijk")), stream);
  for (const [html, page] of [
    [ld(video), x],
    [ld({video, url: "/reel/another/"}), ig],
    [ld([video, {...video, contentUrl: file + "?2"}]), ig],
    [ld({...video, requiresSubscription: true}), ig],
    [ld({...video, isAccessibleForFree: "false"}), ig],
    [ld(video) + '<video controlslist="nodownload">', ig],
    [ld(video) + '<meta property="og:url" content="/p/another/">', ig],
    [ld(video), new URL("https://instagram.com/demo/")],
    ['<meta name="twitter:player:stream" content="https://video.twimg.com.example/test.mp4">', x],
  ]) assert.throws(() => mediaLocation(html, page));
  for (const link of [ig.href, x.href, "https://youtu.be/abcdefghijk", "https://vm.tiktok.com/short"])
    assert.equal(hostedMediaLink(link), true);
  for (const link of [url, file, "https://x.com/me", "https://www.instagram.com.evil.example/reel/demo/", "https://youtube.com/watch?v=abcdefghijk&v=12345678901"])
    assert.equal(hostedMediaLink(link), false);
  await inDirectory(async (dir) => {
    for (const link of [x, ig]) await assert.rejects(resolveMedia(link.href, dir, signal,
      async () => new Response(null, {status:302, headers: {location: link.pathname.replace("234","987").replace("demo","other")}})), {code:"SOURCE_BLOCKED"});
  });
});
test("no credentials, nonstandard ports, protected sources, internal hosts or insecure redirects", async () => {
  for (const raw of [
    "file:///tmp/x",
    "http://video.test/",
    "https://a:b@studio.example/",
    "https://x.example:8443/",
    "https://music.youtube.com/watch?v=abcdefghijk",
  ])
    assert.throws(() => publicLink(raw));
  process.env.LUKAS_FETCH_ALLOWLIST = "127.0.0.1";
  await inDirectory(async (dir) => {
    for (const host of ["127.0.0.1", "[::1]", "169.254.169.254", "[::ffff:7f00:1]"]) {
      await assert.rejects(resolveMedia("https://" + host + "/video", dir, signal), { code: "SOURCE_BLOCKED" });
    }
    const redirect = (location) => new Response(null, { status: 302, headers: { location } });
    const run = (fn) => resolveMedia(url, dir, signal, fn);
    await assert.rejects(
      resolveMedia(
        "https://youtu.be/abcdefghijk",
        dir,
        signal,
        async () => redirect("https://www.youtube.com/watch?v=otherclip01"),
        "mp3",
      ),
      { code: "SOURCE_BLOCKED" },
    );
    await assert.rejects(
      run(async () => redirect("http://x.test/file")),
      { code: "SOURCE_BLOCKED" },
    );
    await assert.rejects(
      run(async () => redirect(url)),
      { code: "SOURCE_BLOCKED" },
    );
    for (const [status, code] of [
      [403, "SOURCE_DENIED"],
      [429, "SOURCE_BUSY"],
      [404, "SOURCE_MISSING"],
      [206, "INCOMPLETE"],
      [500, "SOURCE_FAILED"],
    ])
      await assert.rejects(
        run(async () => new Response(null, { status })),
        { code },
      );
    await assert.rejects(
      run(async () => new Response("x", { headers: { "content-length": "123", "content-type": "video/mp4" } })),
      { code: "INCOMPLETE" },
    );
    await assert.rejects(
      run(async () => new Response(null, { headers: { "content-length": String(129 * 1024 * 1024) } })),
      { code: "MEDIA_LIMIT" },
    );
    await assert.rejects(
      run(async () => new Response("x".repeat(5 * 1024 * 1024), { headers: { "content-type": "text/html" } })),
      { code: "MEDIA_LIMIT" },
    );
    await assert.rejects(
      run(async () => new Response("#EXTM3U", { headers: { "content-type": "application/x-mpegURL" } })),
      { code: "INVALID_MEDIA" },
    );
  });
});
test("redirects and one published media link use public-only manual fetch on every hop", async () =>
  inDirectory(async (dir) => {
    const seen = [];
    const path = await resolveMedia(url, dir, signal, async (src, opts) => {
      seen.push(src);
      assert.equal(opts.publicOnly, true);
      assert.equal(opts.redirect, "manual");
      assert.equal(opts.signal, signal);
      assert.ok(!new Headers(opts.headers).has("authorization") && !new Headers(opts.headers).has("cookie"));
      if (seen.length === 1) return new Response(null, { status: 302, headers: { location: "/page" } });
      if (seen.length === 2)
        return new Response('<video src="film.mp4">', {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      return new Response("mock-bytes", { headers: { "content-type": "video/mp4" } });
    });
    assert.deepEqual(seen, [url, "https://studio.example/page", "https://studio.example/film.mp4"]);
    assert.equal(await readFile(path, "utf8"), "mock-bytes");
  }));
test("real media conversion verifies duration, filenames and streams, including a silent video with no audio stream", async () =>
  inDirectory(async (dir) => {
    const path = join(dir, "input");
    const blank = ["-v", "error", "-f", "lavfi", "-i", "color=s=128x72:r=10:d=2"];
    execFileSync("ffmpeg", [
      ...blank,
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=2",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-f",
      "mp4",
      path,
    ]);
    for (const invalid of ["archive", "MP3", null, ["mp3"]]) {
      await assert.rejects(renderMedia(path, invalid, signal), { code: "INVALID_REQUEST" });
    }
    for (const [target, codecs] of [
      ["mp3", ["mp3"]],
      ["m4a", ["aac"]],
      ["mp4", ["h264", "aac"]],
      ["original", ["h264", "aac"]],
    ]) {
      const result = await renderMedia(path, target, signal);
      assert.equal(result.path, target === "original" ? path : join(dir, "export." + target));
      const info = JSON.parse(
        execFileSync("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_name:format=duration",
          "-of",
          "json",
          result.path,
        ]),
      );
      assert.deepEqual(
        info.streams.map((s) => s.codec_name),
        codecs,
      );
      assert.ok(Math.abs(+info.format.duration - 2) < 0.15);
      assert.equal((await stat(result.path)).size, result.size);
      if (target === "original") assert.deepEqual(await readFile(path), await readFile(result.path));
    }
    execFileSync("ffmpeg", [...blank, "-y", "-c:v", "libx264", "-f", "mp4", path]);
    await assert.rejects(renderMedia(path, "mp3", signal), { code: "NO_AUDIO" });
    await writeFile(path, "#EXTM3U\n#EXTINF:2\nhttps://invalid.example/1");
    await assert.rejects(renderMedia(path, "mp4", signal), { code: "INVALID_MEDIA" });
    assert.ok((await readdir(dir)).length <= 4);
  }));

test("each site fixture goes from one share link to an actual downloadable MP3", async () =>
  inDirectory(async (dir) => {
    const data = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=128x72:r=10:d=1",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=1",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ]);
    for (const [share, location, html, media] of [
      ["https://youtu.be/abcdefghijk", "https://www.youtube.com/watch?v=abcdefghijk", yt(format), stream],
      ["https://vm.tiktok.com/short", "https://www.tiktok.com/@studio/video/12345", tiktok({}), cdn],
      ["https://twitter.com/test/status/234", "https://x.com/test/status/234",
        '<meta name="twitter:player:stream" content="https://video.twimg.com/test.mp4">', "https://video.twimg.com/test.mp4"],
      [
        "https://instagr.am/reel/12345",
        "https://www.instagram.com/reel/12345/",
        '<meta property="og:video" content="https://a.cdninstagram.com/file.mp4">',
        "https://a.cdninstagram.com/file.mp4",
      ],
    ]) {
      const work = await mkdtemp(join(dir, "provider-"));
      const seen = [];
      const input = await resolveMedia(share, work, signal, async (raw) => {
        seen.push(raw);
        if (raw === share) return new Response(null, { status: 302, headers: { location } });
        if (raw === location) return new Response(html, { headers: { "content-type": "text/html" } });
        assert.equal(raw, media);
        return new Response(data, {
          headers: { "content-type": "video/mp4", "content-length": String(data.length) },
        });
      });
      const output = await renderMedia(input, "mp3", signal);
      assert.deepEqual(seen, [share, location, media]);
      assert.equal(output.mime, "audio/mpeg");
      assert.ok(output.size > 1000);
    }
  }));

const sound = {
  url: "https://r1.googlevideo.com/audio",
  mimeType: 'audio/mp4; codecs="mp4a.40.2"',
  bitrate: 128000,
};
const image = {
  url: "https://r1.googlevideo.com/video",
  mimeType: 'video/mp4; codecs="avc1"',
  height: 360,
};
const share = new URL("https://youtu.be/abcdefghijk?si=test");
const separate = (...tracks) => yt(null, { streamingData: { adaptiveFormats: tracks } });

test("audio exports use a complete public audio track without downloading video", () => {
  for (const target of ["mp3", "m4a"]) {
    assert.equal(mediaLocation(separate(image, sound), share, target), sound.url);
    assert.equal(mediaLocation(separate({ ...sound, mimeType: "audio/webm" }), share, target), sound.url);
    assert.equal(mediaLocation(yt(format), share, target), stream);
    const both = yt(null, { streamingData: { formats: [format], adaptiveFormats: [sound] } });
    assert.equal(mediaLocation(both, share, target), sound.url);
    assert.equal(mediaLocation(both, share, "mp4"), stream);
    assert.equal(mediaLocation(both, share, "original"), stream);
  }
  assert.throws(() => mediaLocation(separate(image, sound), share, "original"), { code: "NO_ORIGINAL" });
  assert.throws(() => mediaLocation(separate(image), share, "mp3"), { code: "NO_DIRECT_TRACK" });
  assert.throws(() => mediaLocation(separate(sound), share, "mp4"), { code: "NO_DIRECT_TRACK" });
});

test("separate tracks retain source, permission, size and protection checks", () => {
  const page = { streamingData: { adaptiveFormats: [sound, image] } };
  for (const override of [
    { videoDetails: { videoId: "abcdefghijk", isPrivate: true } },
    { videoDetails: { videoId: "abcdefghijk", isLive: true } },
    { videoDetails: { videoId: "abcdefghijk", isLiveContent: true } },
    { playabilityStatus: { status: "LOGIN_REQUIRED" } },
    { streamingData: { adaptiveFormats: [sound], licenseInfos: [{}] } },
    { microformat: { playerMicroformatRenderer: { category: "Music" } } },
  ])
    assert.throws(() => mediaLocation(yt(null, { ...page, ...override }), share, "mp3"), {
      code: "PAGE_RESTRICTED",
    });
  for (const field of [
    { signatureCipher: "hidden" },
    { cipher: "hidden" },
    { drmTrackType: "X" },
    { drmFamilies: ["X"] },
    { url: "https://cdn.example.invalid/audio" },
    { url: "https://r1.googlevideo.com/index.m3u8" },
    { url: "http://r1.googlevideo.com/track" },
    { url: "https://127.0.0.1/" },
    { contentLength: "-1" },
  ]) {
    const html = separate({ ...sound, ...field }, image);
    for (const target of ["mp3", "m4a", "mp4"])
      assert.throws(() => mediaLocation(html, share, target), { code: "NO_DIRECT_TRACK" });
  }
  assert.throws(
    () =>
      mediaLocation(
        separate({ ...image, contentLength: "130000000" }, { ...sound, contentLength: "12000000" }),
        share,
        "mp4",
      ),
    { code: "MEDIA_LIMIT" },
  );
  assert.throws(() => mediaLocation(yt(null, { ...page, videoDetails: { videoId: "other" } }), share, "mp3"), {
    code: "PAGE_UNAVAILABLE",
  });
});

test("synthetic split video and audio export through the real encoders, with redirects checked for each track", async () =>
  inDirectory(async (dir) => {
    const make = (source, codec, seconds = 2) =>
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        source,
        "-t",
        String(seconds),
        "-c",
        codec,
        "-movflags",
        "frag_keyframe+empty_moov",
        "-f",
        "mp4",
        "pipe:1",
      ]);
    const frames = make("color=s=128x72:r=10", "libx264");
    const tone = make("sine=frequency=435:sample_rate=44100", "aac");
    for (const target of ["mp3", "m4a", "mp4", "redirect", "short"]) {
      const work = await mkdtemp(join(dir, "split-"));
      const seen = [];
      const request = async (raw, opts) => {
        seen.push(raw);
        assert.equal(opts.publicOnly, true);
        assert.equal(opts.credentials, "omit");
        assert.equal(opts.redirect, "manual");
        assert.equal(opts.signal, signal);
        if (raw === share.href)
          return new Response(separate(image, sound), { headers: { "content-type": "text/html" } });
        if (raw === image.url) return new Response(frames, { headers: { "content-type": "video/mp4" } });
        assert.equal(raw, sound.url);
        if (target === "redirect")
          return new Response(null, { status: 302, headers: { location: "https://other.invalid/file" } });
        return new Response(target === "short" ? make("anullsrc", "aac", 1) : tone, {
          headers: { "content-type": "audio/mp4" },
        });
      };
      if (target === "redirect") {
        await assert.rejects(resolveMedia(share.href, work, signal, request, "mp4"), { code: "SOURCE_BLOCKED" });
        assert.deepEqual(seen, [share.href, image.url, sound.url]);
        continue;
      }
      const input = await resolveMedia(share.href, work, signal, request, target === "short" ? "mp4" : target);
      if (target === "short") {
        await assert.rejects(renderMedia(input, "mp4", signal), { code: "INCOMPLETE" });
        continue;
      }
      const result = await renderMedia(input, target, signal);
      assert.deepEqual(seen, target === "mp4" ? [share.href, image.url, sound.url] : [share.href, sound.url]);
      const info = JSON.parse(
        execFileSync("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_name:format=duration",
          "-of",
          "json",
          result.path,
        ]),
      );
      assert.deepEqual(
        info.streams.map((s) => s.codec_name),
        target === "mp4" ? ["h264", "aac"] : target === "mp3" ? ["mp3"] : ["aac"],
      );
      assert(Math.abs(Number(info.format.duration) - 2) < 0.2);
      const decoded = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-i",
        result.path,
        "-map",
        "0:a:0",
        "-f",
        "s16le",
        "pipe:1",
      ]);
      assert(decoded.some((b) => b !== 0));
    }
  }));

test("no audio stream rejects both audio targets but still yields a video-only MP4", async () =>
  inDirectory(async (dir) => {
    const input = join(dir, "input");
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "color=s=128x72:r=10:d=1",
      "-an", "-c:v", "libx264", "-f", "mp4", input,
    ]);
    for (const target of ["m4a", "mp3"]) {
      await assert.rejects(renderMedia(input, target, signal), { code: "NO_AUDIO" });
      assert.deepEqual(await readdir(dir), ["input"]);
    }
    const result = await renderMedia(input, "mp4", signal);
    const { streams } = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_name", "-of", "json", result.path,
    ]));
    assert.deepEqual(streams.map((track) => track.codec_name), ["h264"]);
  }));

for (const interruption of ["stream error", "premature EOF", "partial response"]) {
  test("split MP4 refuses incomplete second track: " + interruption, async () =>
    inDirectory(async (dir) => {
      const seen = [];
      const request = async (raw) => {
        seen.push(raw);
        if (raw === share.href)
          return new Response(separate(image, sound), { headers: { "content-type": "text/html" } });
        if (raw === image.url)
          return new Response(new Uint8Array([1, 2]), { headers: { "content-type": "video/mp4" } });
        const partial = interruption === "partial response";
        const body = new ReadableStream({
          start(controller) { controller.enqueue(new Uint8Array([3])); },
          pull(controller) {
            if (interruption === "stream error") controller.error(new TypeError("fixture disconnected"));
            else controller.close();
          },
        });
        return new Response(body, {
          status: partial ? 206 : 200,
          headers: { "content-type": "audio/mp4", "content-length": partial ? "1" : "2" },
        });
      };
      await assert.rejects(resolveMedia(share.href, dir, signal, request, "mp4"), { code: "INCOMPLETE" });
      assert.deepEqual(seen, [share.href, image.url, sound.url]);
      assert.equal((await readdir(dir)).some((name) => name.startsWith("export.")), false);
    }));
}
