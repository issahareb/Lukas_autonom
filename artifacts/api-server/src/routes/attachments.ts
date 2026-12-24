// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesAttachmentsMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { attachmentContent, positiveId, previewable } from "../lib/attachment-content";
import multer from "multer";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { exportMp3, VideoError } from "../lib/video-frames";
import { reviewQueue, beginUpload, scratchAvailable, videoQuota, selectionError } from "../lib/media-capacity";
import { checkedInline, CHUNKED_VIDEO, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES, storeVideo, videoBytes, videoHeader } from "../lib/attachment-video";
import { db } from "@workspace/db";
import { attachments, conversations } from "@workspace/db";
import { eq, isNull, and, sql } from "drizzle-orm";
import { logger } from "../lib/logger";
import { recordDebugEvent } from "../lib/debug-log";

const router = Router();

export { MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES } from "../lib/attachment-video";

// Ending fallback: the MIME type comes from the client and is not reliable — depending on the
// operating system/browser, clear cases end up as "application/octet-stream" here (in the test
// exactly the same happens with a .mp4). Without this fallback, a video would be treated as an
// "unknown format".
const EXT_KIND: Record<string, "image" | "pdf" | "text" | "video"> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image",
  heic: "image", heif: "image", avif: "image", bmp: "image", svg: "image",
  pdf: "pdf",
  txt: "text", md: "text", csv: "text", json: "text", log: "text", yml: "text", yaml: "text",
  mp4: "video", mov: "video", webm: "video", avi: "video", mkv: "video", m4v: "video",
};

/** Images can really see the model, read PDFs, text anyway. */
export function attachmentKind(
  mimeType: string,
  filename?: string,
): "image" | "pdf" | "text" | "video" | "other" {
  if (mimeType === "image/svg+xml") return "text";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.startsWith("text/") || mimeType === "application/json") return "text";
  if (mimeType.startsWith("video/")) return "video";

  const ext = filename?.split(".").pop()?.toLowerCase();
  if (ext && EXT_KIND[ext]) return EXT_KIND[ext];
  return "other";
}

// Multer can report errors before Express enters the route. Handle them
// here so mobile clients get a useful status instead of an HTML 500 page.
const tooLarge = { code: "UPLOAD_LIMIT", error: "Maximum 128 MiB per video or batch and 20 MiB per other file." };
const metadata = {
  id: attachments.id, messageId: attachments.messageId, filename: attachments.filename,
  mimeType: attachments.mimeType, sizeBytes: attachments.sizeBytes, createdAt: attachments.createdAt,
};

function receiveFiles(directory: string, hashes: Map<string,string>) {
  let total = 0;
  const storage: multer.StorageEngine = {
    _handleFile(_req, file, done) {
      const path = join(directory, randomUUID());
      const hash = createHash("sha256");
      let size = 0;
      const limit = attachmentKind(file.mimetype, file.originalname) === "video" ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          hash.update(chunk);
          size += chunk.length;
          total += chunk.length;
          // Drain the part on overflow without writing any more private data.
          callback(null, size <= limit && total <= MAX_VIDEO_BYTES ? chunk : undefined);
        },
      });
      pipeline(file.stream, count, createWriteStream(path, { mode: 0o600, flags: "wx" })).then(
        () => {
          if (size > limit || total > MAX_VIDEO_BYTES) return done(new multer.MulterError("LIMIT_FILE_SIZE"));
          hashes.set(path, hash.digest("hex"));
          done(null, { path, size });
        },
        done,
      );
    },
    // The handler owns the whole private directory, including partial files.
    _removeFile(_req, _file, done) { done(null); },
  };
  return multer({ storage, limits: { fileSize: MAX_VIDEO_BYTES, files: 5, fields: 0, parts: 6 } }).array("files", 5);
}

// This is an authenticated single-owner route. Share the allowance across
// conversations and reject excess uploads before DB access or temporary files.
const uploadLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: () => "owner-uploads",
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { code: "UPLOAD_RATE", error: "Too many requests. Try again shortly." },
});

class StorageFull extends Error {}
router.post("/attachments/:conversationId", uploadLimit, async (req, res) => {
  const release = beginUpload();
  if (!release) return void res.set("Retry-After","5").status(429).json({
    code:"UPLOAD_BUSY", error:"Too many requests. Try again shortly.",
  });
  let directory: string | undefined;
  try {
    const conversationId = positiveId(req.params.conversationId);
    if (!conversationId) return void res.status(400).json({ error: localizedCopy.invalidConversationId });
    if (Number(req.headers["content-length"]) > MAX_VIDEO_BYTES + 1024 * 1024)
      return void res.status(413).json(tooLarge);
    const [conv] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, conversationId));
    if (!conv) return void res.status(404).json({ error: "Conversation not found" });
    if (!await scratchAvailable(512 * 1024 * 1024)) return void res.status(507).json({
      code:"UPLOAD_TEMP",error:"Temporary storage is low. Try again later.",
    });
    const hashes = new Map<string,string>();
    directory = await mkdtemp(join(tmpdir(), "lukas-attachments-"));
    const receive = receiveFiles(directory, hashes);
    await new Promise<void>((resolve, reject) => receive(req, res, err => err ? reject(err) : resolve()));
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (!files.length) return void res.status(400).json({ error: localizedCopy.noFileReceived });

    const types: string[] = [];
    for (const file of files) {
      const large = file.size > MAX_UPLOAD_BYTES;
      const data = large ? await videoHeader(file.path) : await readFile(file.path);
      let type: string;
      try {
        type = attachmentContent(file.originalname, file.mimetype, data);
      } catch {
        return void res.status(400).json({ error: "Invalid or incomplete file. Check its name, type and content." });
      }
      if (large && !type.startsWith("video/")) return void res.status(413).json(tooLarge);
      types.push(type);
    }
    const videos = files.filter((_, i) => types[i].startsWith("video/"));
    if (videos.length > 1) return void res.status(413).json({code:"VIDEO_SELECTION", error:selectionError});
    const rows = await db.transaction(async tx => {
      if (videos.length) {
        // Serialize the quota decision and commit across replicas. Read under READ COMMITTED
        // after acquiring the lock so concurrent uploads cannot consume the same slot.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(187493, 191)`);
        // Explicit opt-in only. A sent message is never an expiry candidate.
        const days = process.env.LUKAS_VIDEO_DRAFT_DAYS ?? "";
        if (/^[1-9]\d{0,3}$/.test(days)) {
          await tx.execute(sql`DELETE FROM lukas_attachments WHERE message_id IS NULL
            AND mime_type LIKE 'video/%' AND created_at < now() - make_interval(days => ${Number(days)}::int)`);
        }
        const [usage] = await tx.select({bytes:sql<string>`coalesce(sum(${attachments.sizeBytes}),0)`})
          .from(attachments).where(sql`${attachments.mimeType} LIKE 'video/%'`);
        const used = Number(usage.bytes);
        if (!Number.isSafeInteger(used) || used < 0 || used + videos[0].size > videoQuota()) throw new StorageFull();
      }
      const uploaded = [];
      for (const [i, file] of files.entries()) {
        const large = file.size > MAX_UPLOAD_BYTES;
        const videoSha256 = types[i].startsWith("video/") ? hashes.get(file.path) : null;
        if (videoSha256 === undefined) throw Error("Missing video digest");
        const [row] = await tx.insert(attachments).values({
          conversationId, videoSha256, filename: file.originalname, mimeType: types[i], sizeBytes: file.size,
          data: large ? CHUNKED_VIDEO : (await readFile(file.path)).toString("base64"),
        }).returning(metadata);
        if (large) await storeVideo(tx, row.id, file.path, file.size);
        uploaded.push(row);
      }
      return uploaded;
    }, {isolationLevel:"read committed"});
    res.status(201).json(rows.map(({ id, filename, mimeType, sizeBytes, createdAt }) => ({
      id, filename, mimeType, sizeBytes, kind: attachmentKind(mimeType, filename),
      url: `/api/attachments/file/${id}`, createdAt: createdAt.toISOString(),
    })));
  } catch (error) {
    if (error instanceof StorageFull) return void res.status(507).json({
      code:"VIDEO_STORAGE",error:"Video storage is full. Review stored clips before uploading more.",
    });
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") return void res.status(413).json(tooLarge);
      return void res.status(400).json({ code: "UPLOAD_FILES", error: "Select up to five files at a time." });
    }
    // A database exception can contain the file bytes in its query parameters.
    const safe = new Error("Attachment upload failed");
    logger.error({ err: safe }, "Attachment upload error");
    recordDebugEvent("attachments/upload", safe);
    res.status(500).json({ error: "Upload failed" });
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 2 })
      .catch(() => logger.warn("Attachment cleanup failed"));
    release();
  }
});

// The same owner authentication as uploads. Both IDs must match, even for
// pending files. This route never submits a chat message or starts a model.
router.post("/attachments/:conversationId/:id/mp3", uploadLimit, async (req, res) => {
  const id = positiveId(req.params.id);
  const conversationId = positiveId(req.params.conversationId);
  res.set("Cache-Control", "private, no-store");
  if (!conversationId || !id) return void res.sendStatus(400);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once("close", cancel);
  let release: (() => void) | null = null;
  try {
    release = await reviewQueue.acquire(controller.signal);
    if (!release) return void res.sendStatus(429);
    if (!await scratchAvailable(256 * 1024 * 1024)) return void res.sendStatus(507);
    const [row] = await db.select().from(attachments).where(and(
      eq(attachments.id, id), eq(attachments.conversationId, conversationId),
    ));
    if (!row) return void res.sendStatus(404);
    if (!row.mimeType.startsWith("video/") || row.sizeBytes > MAX_VIDEO_BYTES)
      return void res.sendStatus(415);
    const source = row.data === CHUNKED_VIDEO ? videoBytes(row) : checkedInline(row);
    const bytes = await exportMp3(source, controller.signal);
    if (!res.destroyed) res.set({
      "Content-Type": "audio/mpeg",
      "Content-Disposition": 'attachment; filename="audio-' + id + '.mp3"',
      "X-Content-Type-Options": "nosniff",
    }).send(bytes);
  } catch (error) {
    if (res.destroyed || res.headersSent) return;
    if (error instanceof VideoError) return void res.sendStatus(
      error.code === "limits" ? 413 : error.code === "decoder" ? 503 : 422,
    );
    res.sendStatus(500);
  } finally {
    res.off("close", cancel);
    release?.();
  }
});

// Read the original bytes, including Safari range requests.
router.get("/attachments/file/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return void res.status(400).json({error:"Invalid attachment ID."});
    const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
    if (!row) return void res.status(404).json({ error: "Attachment not found" });

    res.setHeader("Content-Type", row.mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader(
      "Content-Disposition",
      `${previewable(row.mimeType) ? "inline" : "attachment"}; filename="${encodeURIComponent(row.filename)}"`,
    );
    if (row.data === CHUNKED_VIDEO && row.mimeType.startsWith("video/")) {
      res.setHeader("Accept-Ranges", "bytes");
      const ranges = req.range(row.sizeBytes);
      if (ranges === -1) {
        res.setHeader("Content-Range", "bytes */" + row.sizeBytes);
        return void res.status(416).end();
      }
      const range = Array.isArray(ranges) && ranges.type === "bytes" && ranges.length === 1 ? ranges[0] : undefined;
      const start = range?.start ?? 0, end = range?.end ?? row.sizeBytes - 1;
      if (range) res.status(206).setHeader("Content-Range", `bytes ${start}-${end}/${row.sizeBytes}`);
      res.setHeader("Content-Length", end - start + 1);
      if (req.method === "HEAD") return void res.end();
      await pipeline(Readable.from(videoBytes(row, start, end)), res);
      return;
    }
    res.send(Buffer.from(checkedInline(row), "base64"));
  } catch (err) {
    if (res.destroyed || res.headersSent) return void res.destroy();
    logger.error({ err }, "Attachment fetch error");
    res.status(500).json({ error: "Abruf fehlgeschlagen" });
  }
});

// APPROPRIATION OF A CONVERSATION
router.get("/attachments/:conversationId", async (req, res) => {
  try {
    const conversationId = positiveId(req.params.conversationId);
    if (!conversationId) return void res.status(400).json({error: localizedCopy.invalidConversationId});
    const rows = await db
      .select(metadata)
      .from(attachments)
      .where(eq(attachments.conversationId, conversationId));
    res.json(
      rows.map((r) => ({
        id: r.id,
        messageId: r.messageId,
        filename: r.filename,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        kind: attachmentKind(r.mimeType, r.filename),
        url: `/api/attachments/file/${r.id}`,
        createdAt: r.createdAt.toISOString(),
      })),
    );
  } catch (err) {
    logger.error({ err }, "Attachment list error");
    res.status(500).json({ error: "Abruf fehlgeschlagen" });
  }
});

// Discard a pending attachment.
router.delete("/attachments/file/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return void res.status(400).json({error:"Invalid attachment ID."});
    // Only not yet sent attachments are allowed to go – otherwise an already sent message would lose
    // its context afterwards.
    const deleted = await db
      .delete(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.messageId)))
      .returning({ id: attachments.id });
    if (deleted.length === 0) {
      return void res.status(404).json({ error: localizedCopy.notFoundAlreadySent });
    }
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "Attachment delete error");
    res.status(500).json({ error: localizedCopy.failureDelete });
  }
});

export default router;
