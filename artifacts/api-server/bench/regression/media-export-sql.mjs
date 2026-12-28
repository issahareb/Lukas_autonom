// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real owner authentication, PostgreSQL, FFmpeg and streamed HTTP response.
// An offline process guard denies non-loopback connections.
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdtemp, readFile, rm, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPostgres, privateUrl, runInFixture } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (process.argv[2] !== "worker") {
  // Use an independent process and DB per scenario to keep the route's real rate limit.
  for (const [scenario, count] of [["standard", 3], ["disconnect", 1]]) {
    await withPostgres(async (_db, url) => {
      const report = runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker", scenario], {
        timeout: 100000,
      });
      const lines = report.split("\n").filter((l) => l.startsWith("PASS"));
      assert.equal(lines.length, count);
      console.log(lines.join("\n"));
    });
  }
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  const token = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), "conversion-api-"));
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    TMPDIR: dir,
    LUKAS_API_TOKEN: token,
  });
  const express = (await import("express")).default;
  const { pool } = await import("@workspace/db");
  const { default: router } = await import("../../src/routes/media-export.ts");
  const { lukasAuth } = await import("../../src/middlewares/auth.ts");
  const { setEmergencyStopState } = await import("../../src/lib/emergency-stop-state.ts");
  const server = express().use(express.json()).use("/api", lukasAuth, router).listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = "http://127.0.0.1:" + server.address().port + "/api/media/export";
  const send = (input, credential = token) =>
    fetch(endpoint, {
      method: "POST",
      headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  const q = (sql, args) => pool.query(sql, args);
  const remote = { authorized: true, url: "https://127.0.0.1/secret-test", format: "mp4" };
  const draft = { authorized: true, conversationId: 1, attachmentId: 1, format: "mp3" };
  async function denied(input, code) {
    const reply = await send(input);
    assert.ok(reply.status >= 400);
    assert.deepEqual(await reply.json(), { code });
  }
  async function checkExport() {
    const path = join(dir, "silent.mp4");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=128x72:r=10:d=90",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=90",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      path,
    ]);
    const data = await readFile(path);
    const digest = createHash("sha256").update(data).digest("hex");
    await q("INSERT INTO lukas_conversations(id,title) VALUES (1,'Media fixture'),(2,'Other')");
    await q(
      "INSERT INTO lukas_attachments(id,conversation_id,filename,mime_type,size_bytes,data,video_sha256) VALUES (1,1,'silent.mp4','video/mp4',$1,$2,$3)",
      [data.length, data.toString("base64"), digest],
    );
    if (process.argv[3] === "disconnect") {
      const response = await send(draft);
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const { done, value } = await reader.read();
      assert.equal(done, false);
      assert.ok(value.length > 0 && value.length < Number(response.headers.get("content-length")));
      await reader.cancel();
      // Waiting for the queue lease also waits for the route's cleanup in finally.
      const { reviewQueue } = await import("../../src/lib/media-capacity.ts");
      const release = await reviewQueue.acquire(AbortSignal.timeout(5000));
      assert.ok(release);
      release();
      assert.equal((await readdir(dir)).some((name) => name.startsWith("lukas-export-")), false);
      const retry = await send({ ...draft, format: "original" });
      assert.equal(retry.status, 200);
      assert.deepEqual(Buffer.from(await retry.arrayBuffer()), data);
      console.log("PASS cancelled MP3 body releases queue and workspace, original draft still downloads");
      return;
    }
    assert.equal((await send(draft, "bad")).status, 401);
    await denied({ ...draft, authorized: false }, "INVALID_REQUEST");
    await denied({ ...remote, format: "mp4;exit" }, "INVALID_REQUEST");
    await denied({ ...remote, attachmentId: 1, conversationId: 1 }, "INVALID_REQUEST");
    await denied(remote, "SOURCE_BLOCKED");
    setEmergencyStopState(true);
    await denied(draft, "STOPPED");
    setEmergencyStopState(false);
    console.log(
      "PASS owner authentication, source consent, format validation, private URLs and emergency stop",
    );
    await denied({ ...draft, conversationId: 2 }, "NOT_FOUND");
    const file = await send(draft);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "audio/mpeg");
    assert.equal(file.headers.get("content-disposition"), 'attachment; filename="lukas-media.mp3"');
    assert.match(file.headers.get("cache-control"), /no-store/);
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(bytes.length, Number(file.headers.get("content-length")));
    const mp3 = join(dir, "export.mp3");
    await writeFile(mp3, bytes);
    const duration = Number(
      execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "-i", mp3])
        .toString()
        .trim(),
    );
    const decoded = execFileSync(
      "ffmpeg",
      ["-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
      { input: bytes, maxBuffer: 2_000_000 },
    );
    assert.ok(Math.abs(decoded.length / 16000 - 90) < 0.1);
    assert.ok(Math.abs(duration - 90) < 0.1);
    assert.equal((await q("SELECT count(*)::int AS n FROM lukas_attachments")).rows[0].n, 1);
    console.log(
      "PASS verified 90 seconds of decoded MP3 from a private 90-second draft without a second stored file",
    );
    await q("UPDATE lukas_attachments SET data='@video-chunks:1' WHERE id=1");
    await q("INSERT INTO lukas_attachment_chunks(attachment_id,part,chunk_sha256,data) VALUES(1,0,$1,$2)", [
      digest,
      data.toString("base64"),
    ]);
    const original = await send({ ...draft, format: "original" });
    assert.equal(original.status, 200);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), data);
    await q("UPDATE lukas_attachment_chunks SET chunk_sha256=repeat('0',64)");
    await denied(draft, "INCOMPLETE");
    await q("UPDATE lukas_attachments SET message_id=23 WHERE id=1");
    await denied(draft, "NOT_FOUND");
    for (let i = 0; i < 20 && (await readdir(dir)).some((s) => s.startsWith("lukas-export-")); i++)
      await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(
      (await readdir(dir)).some((s) => s.startsWith("lukas-export-")),
      false,
    );
    console.log(
      "PASS conversation binding, chunk integrity, original download, sent-file exclusion and workspace cleanup",
    );
  }
  try {
    await checkExport();
  } finally {
    server.close();
    server.closeAllConnections();
    await pool.end();
    await rm(dir, { recursive: true, force: true });
  }
}
