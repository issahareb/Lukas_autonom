// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real multipart, storage and range handling. No API credentials, model or external service.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { openAsBlob, createReadStream } from "node:fs";
import { mkdtemp, rm, stat, writeFile, truncate } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import express from "express";
import { startPglite } from "../lib/db/pglite.mjs";

const exec = promisify(execFile);
const digest = async (stream) => {
  const sha = createHash("sha256");
  for await (const chunk of stream) sha.update(chunk);
  return sha.digest("hex");
};
const mib = 1024 * 1024;
test(
  "chat videos survive storage and seeking, size and scope rules stay in force",
  { timeout: 180000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "lukas-upload-check-"));
    const database = await startPglite();
    const saved = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    let server, pool;
    t.after(async () => {
      server?.close();
      await pool?.end();
      if (saved === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = saved;
      await rm(dir, { recursive: true, force: true });
      await database.stop();
    });
    const deploy = fileURLToPath(new URL("../lib/db/deploy.mjs", import.meta.url));
    await exec(process.execPath, [deploy, "--migrate-only"]);
    await exec(process.execPath, [deploy, "--migrate-only"]);
    ({ pool } = await import("@workspace/db"));
    const { default: router } = await import("../artifacts/api-server/src/routes/attachments.ts");
    const { videoBytes, CHUNKED_VIDEO } = await import("../artifacts/api-server/src/lib/attachment-video.ts");
    server = express().use(router).listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + "/attachments/";
    await pool.query("INSERT INTO lukas_conversations(title) VALUES ('Test'),('Second')");
    const upload = (parts, id = 1) => {
      const form = new FormData();
      for (const [file, name] of parts) form.append("files", file, name);
      return fetch(url + id, { method: "POST", body: form });
    };
    const path = join(dir, "clip.mov");
    const full = process.env.LUKAS_TEST_VIDEO === "1";
    if (full) {
      await exec("ffmpeg", [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=480x270:rate=30",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "90",
        "-c:a",
        "pcm_s16le",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-b:v",
        "8500k",
        "-minrate",
        "8500k",
        "-maxrate",
        "8500k",
        "-bufsize",
        "8500k",
        "-x264-params",
        "nal-hrd=cbr",
        "-movflags",
        "+faststart",
        path,
      ]);
    } else {
      await writeFile(path, Buffer.from("0000001466747970717420200000000071742020", "hex"));
      await truncate(path, 21 * mib + 3);
    }
    const bytes = (await stat(path)).size;
    if (full) assert.ok(bytes > 98 * mib && bytes < 110 * mib);
    const clip = [await openAsBlob(path, { type: "video/quicktime" }), "clip.MOV"];
    const note = [new Blob(["hello"], { type: "text/plain" }), "note.txt"];
    const invalid = [new Blob(["short"], { type: "video/quicktime" }), "broken.mov"];
    assert.equal((await upload([note, invalid])).status, 400);
    assert.equal((await upload([note], 2 ** 31)).status, 400);
    assert.equal((await upload(Array(6).fill(note))).status, 400);
    assert.equal((await upload([note], 99)).status, 404);
    const other = join(dir, "large.pdf");
    await writeFile(other, "%PDF-1.7");
    await truncate(other, 20 * mib + 1);
    const denied = await upload([[await openAsBlob(other, { type: "application/pdf" }), "large.pdf"]]);
    assert.equal(denied.status, 413);
    assert.equal((await denied.json()).code, "UPLOAD_LIMIT");
    await truncate(other, 129 * mib);
    assert.equal((await upload([[await openAsBlob(other, { type: "video/mp4" }), "giant.mp4"]])).status, 413);
    assert.equal((await (await fetch(url + "1")).json()).length, 0);
    const response = await upload([note, clip]);
    assert.equal(response.status, 201);
    const [text, video] = await response.json();
    assert.equal(video.kind, "video");
    assert.equal(video.sizeBytes, bytes);
    assert.equal(await (await fetch(url + "file/" + text.id)).text(), "hello");
    assert.equal((await (await fetch(url + "2")).json()).length, 0);
    const listed = await (await fetch(url + "1")).json();
    assert.equal(listed.length, 2);
    assert.ok(listed.every((row) => !("data" in row)));
    const savedVideo = await pool.query("SELECT data FROM lukas_attachments WHERE id=$1", [video.id]);
    assert.equal(savedVideo.rows[0].data, CHUNKED_VIDEO);
    const link = url + "file/" + video.id;
    const seek = (range) => fetch(link, { headers: { Range: range } });
    const r = await seek("bytes=786430-786437");
    assert.equal(r.status, 206);
    assert.equal(r.headers.get("content-range"), "bytes 786430-786437/" + bytes);
    assert.equal(await digest(r.body), await digest(createReadStream(path, { start: 786430, end: 786437 })));
    assert.equal((await seek("bytes=" + bytes + "-")).status, 416);
    const last = await seek("bytes=-12");
    assert.equal(last.status, 206);
    assert.equal(await digest(last.body), await digest(createReadStream(path, { start: bytes - 12 })));
    const download = await fetch(link);
    assert.equal(download.status, 200);
    assert.equal(+download.headers.get("content-length"), bytes);
    assert.equal(await digest(download.body), await digest(createReadStream(path)));
    // A film Lukas made keeps its credit, plays with seeking and is no pending upload.
    const mp4 = Buffer.concat([Buffer.from("00000014667479706d70343200000000", "hex"), Buffer.alloc(400, 7)]);
    const origin = { by: "lukas", kind: "motion-video", script: "Model A", film: "Model A", cut: "L.U.K.A.S.", source: "example.com", seconds: 12 };
    const made = await pool.query(
      "INSERT INTO lukas_attachments(conversation_id,filename,mime_type,size_bytes,data,origin) VALUES (2,'film.mp4','video/mp4',$1,$2,$3) RETURNING id",
      [mp4.length, mp4.toString("base64"), JSON.stringify(origin)],
    );
    const film = url + "file/" + made.rows[0].id;
    assert.deepEqual((await (await fetch(url + "2")).json())[0].origin, origin);
    const part = await fetch(film, { headers: { Range: "bytes=4-7" } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), "ftyp");
    assert.equal((await fetch(film)).headers.get("accept-ranges"), "bytes");
    assert.equal((await fetch(film, { method: "DELETE" })).ok, false, "only an unsent upload can be removed this way");
    assert.equal((await (await fetch(url + "2")).json()).length, 1);
    assert.equal(listed[0].origin ?? null, null);
    await pool.query("DELETE FROM lukas_attachments WHERE id=$1", [made.rows[0].id]);
    t.diagnostic("Verified byte-for-byte download and random access for " + bytes + " bytes.");
    if (full) {
      const { withDecodedVideo } = await import("../artifacts/api-server/src/lib/video-frames.ts");
      const { reviewVideo } = await import("../artifacts/api-server/src/lib/video-review.ts");
      const signal = new AbortController().signal;
      const { stdout: reference } = await exec(
        "ffmpeg",
        [
          "-nostdin",
          "-loglevel",
          "error",
          "-i",
          path,
          "-map",
          "0:a:0",
          "-ac",
          "1",
          "-ar",
          "24000",
          "-f",
          "s16le",
          "pipe:1",
        ],
        { encoding: "buffer", maxBuffer: 6 * mib },
      );
      await withDecodedVideo(videoBytes(video), signal, async (clip) => {
        assert.equal(clip.frameCount, 2700);
        assert.equal(clip.sheets.length, 169);
        assert.equal(clip.sheets.at(-1).times.length, 12);
        const times = clip.sheets.flatMap((sheet) => sheet.times);
        assert.ok(times.every((time, i) => Math.abs(time - i / 30) < 0.000001));
        assert.equal(clip.audio.length, 6);
        const received = [],
          reports = [];
        let images = 0,
          frames = 0,
          charges = 0;
        const reply = await reviewVideo(clip, {
          route: { provider: "local", model: "offline-double", profile: "vision", reason: "test" },
          signal,
          question: "Describe this clip",
          progress: (value) => reports.push(value),
          canContinue: () => true,
          record: () => charges++,
          request: async (input) => {
            assert.equal(input.allowFallback, false);
            assert.equal(input.tools, undefined);
            const parts = input.messages[1].content;
            const response = { route: input.route, finishReason: "stop", toolCalls: [] };
            if (input.videoReview === "audio") {
              const sound = Buffer.from(parts[1].input_audio.data, "base64");
              assert.equal(sound.toString("ascii", 0, 4), "RIFF");
              assert.equal(sound.readUInt32LE(24), 24000);
              assert.equal(sound.readUInt32LE(40), sound.length - 44);
              received.push(sound.subarray(44));
              return { ...response, content: "steady sine wave" };
            }
            assert.equal(input.videoReview, "frames");
            const notes = {};
            for (const image of parts.slice(1)) {
              const sheet = clip.sheets[images++];
              assert.equal(image.image_url.detail, "high");
              assert.equal(image.image_url.url, "data:image/jpeg;base64," + (await sheet.jpeg()));
              for (const time of sheet.times) notes[++frames] = "t=" + time;
            }
            return { ...response, sentImage: true, content: JSON.stringify(notes) };
          },
        });
        const parsed = JSON.parse(reply.evidence);
        assert.equal(parsed.frames.length, 2700);
        assert.equal(parsed.frames.at(-1)[0], 2700);
        assert.equal(parsed.audio.at(-1).to, 90);
        assert.equal(received.length, 6);
        const samples = Buffer.concat(received);
        assert.equal(samples.length, 90 * 24000 * 2);
        assert.ok(samples.equals(reference), "full decoded audio matches a separate FFmpeg decode");
        assert.deepEqual(reports.at(-1), { frames: 2700, total: 2700, audio: 6, windows: 6 });
        assert.equal(charges, 63);
        t.diagnostic(
          "90s, " +
            frames +
            " frames on " +
            images +
            " grids, " +
            samples.length / 2 +
            " samples, " +
            charges +
            " simulated requests.",
        );
      });
    }
    assert.equal((await fetch(link, { method: "DELETE" })).status, 204);
    assert.equal((await fetch(link)).status, 404);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM lukas_attachment_chunks")).rows[0].n, 0);
    // An interrupted write must never leave a visible pending attachment.
    await pool.query("ALTER TABLE lukas_attachment_chunks ADD CONSTRAINT fixture_cancel CHECK (part < 1)");
    assert.equal((await upload([note, clip])).status, 500);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM lukas_attachment_chunks")).rows[0].n, 0);
    assert.equal((await (await fetch(url + "1")).json()).length, 1);
    // Rejected POSTs count too. Changing the conversation cannot reset the
    // owner allowance. GETs remain usable during the cooldown.
    let limited;
    for (let i = 0; i <= 20; i++) {
      const probe = await fetch(url + "0", { method: "POST" });
      if (probe.status === 429) { limited = probe; break; }
      assert.equal(probe.status, 400);
      await probe.text();
    }
    assert.ok(limited);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await limited.json()).code, "UPLOAD_RATE");
    assert.equal((await upload([note], 2)).status, 429);
    const untouched = await fetch(url + "2");
    assert.equal(untouched.status, 200);
    assert.deepEqual(await untouched.json(), []);
  },
);
