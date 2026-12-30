// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { attachments, db } from "@workspace/db";
import { and, eq, isNull } from "drizzle-orm";
import { CHUNKED_VIDEO, checkedInline, videoBytes } from "../lib/attachment-video";
import { MAX_VIDEO_BYTES, reviewQueue, scratchAvailable } from "../lib/media-capacity";
import { emergencyStopActive } from "../lib/emergency-stop-state";
import { MediaError, resolveMedia, type ExportCode } from "../lib/media-source";
import { renderMedia, targets, type MediaTarget } from "../lib/media-conversion";
import { logger } from "../lib/logger";

const router = Router();
const limit = rateLimit({
  keyGenerator: () => "owner-media-export",
  windowMs: 60000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { code: "BUSY" },
});
const status: Record<ExportCode, number> = {
  SOURCE_BLOCKED: 400,
  SOURCE_DENIED: 422,
  SOURCE_MISSING: 422,
  SOURCE_BUSY: 429,
  SOURCE_FAILED: 502,
  PAGE_UNAVAILABLE: 422,
  PAGE_RESTRICTED: 422,
  NO_DIRECT_TRACK: 422,
  NO_ORIGINAL: 422,
  INCOMPLETE: 422,
  INVALID_MEDIA: 422,
  MEDIA_LIMIT: 413,
  NO_AUDIO: 422,
  NO_VIDEO: 422,
  NO_ENCODER: 503,
  STOPPED: 409,
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  BUSY: 429,
  TIMEOUT: 504,
  STORAGE: 507,
};
function validId(id: unknown): id is number {
  return typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2147483647;
}
type RequestData = { format: MediaTarget } & (
  { url: string } | { conversationId: number; attachmentId: number }
);
function parameters(body: unknown): RequestData {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new MediaError("INVALID_REQUEST");
  const { format, authorized, url, conversationId, attachmentId } = body as Record<string, unknown>;
  const target = targets.find((value) => value === format);
  if (authorized !== true || !target) throw new MediaError("INVALID_REQUEST");
  if (Object.keys(body).length === 3 && typeof url === "string" && url.length > 0 && url.length <= 8192)
    return { format: target, url };
  if (Object.keys(body).length === 4 && validId(conversationId) && validId(attachmentId))
    return { format: target, conversationId, attachmentId };
  throw new MediaError("INVALID_REQUEST");
}

async function fromDraft(id: number, conversationId: number, dir: string, signal: AbortSignal) {
  const [file] = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, id),
        eq(attachments.conversationId, conversationId),
        isNull(attachments.messageId),
        isNull(attachments.origin),
      ),
    );
  if (!file || !file.mimeType.startsWith("video/")) throw new MediaError("NOT_FOUND");
  if (file.sizeBytes > MAX_VIDEO_BYTES) throw new MediaError("MEDIA_LIMIT");
  const input = join(dir, "input");
  signal.throwIfAborted();
  try {
    if (file.data === CHUNKED_VIDEO)
      await pipeline(videoBytes(file), createWriteStream(input, { mode: 0o600, flags: "wx" }), { signal });
    else {
      const data = Buffer.from(checkedInline(file), "base64");
      if (data.length !== file.sizeBytes) throw new MediaError("INCOMPLETE");
      await writeFile(input, data, { mode: 0o600, flag: "wx", signal });
    }
  } catch {
    throw new MediaError("INCOMPLETE");
  }
  return input;
}

// Private owner API only. No chat model tool, agent callback, analytics event,
// conversation history, public download token or durable copy of the output.
router.post("/media/export", limit, async (req, res) => {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  const disconnect = new AbortController();
  const close = () => disconnect.abort();
  res.once("close", close);
  const timeout = AbortSignal.timeout(175_000);
  const signal = AbortSignal.any([timeout, disconnect.signal]);
  const stop = setInterval(() => {
    if (emergencyStopActive()) close();
  }, 500);
  let directory: string | undefined;
  let release: (() => void) | null = null;
  try {
    if (!req.is("application/json")) throw new MediaError("INVALID_REQUEST");
    const request = parameters(req.body);
    if (emergencyStopActive()) throw new MediaError("STOPPED");
    release = await reviewQueue.acquire(signal);
    if (!release) throw new MediaError("BUSY");
    if (!(await scratchAvailable(768 * 1024 * 1024))) throw new MediaError("STORAGE");
    signal.throwIfAborted();
    if (emergencyStopActive()) throw new MediaError("STOPPED");
    directory = await mkdtemp(join(tmpdir(), "lukas-export-"));
    const input =
      "url" in request
        ? await resolveMedia(request.url, directory, signal, undefined, request.format)
        : await fromDraft(request.attachmentId, request.conversationId, directory, signal);
    const output = await renderMedia(input, request.format, signal);
    signal.throwIfAborted();
    if (emergencyStopActive()) throw new MediaError("STOPPED");
    res.set({
      "Content-Length": String(output.size),
      "Content-Type": output.mime,
      "Content-Disposition": 'attachment; filename="lukas-media.' + output.ext + '"',
    });
    await pipeline(createReadStream(output.path), res, { signal });
  } catch (err) {
    if (res.destroyed || res.headersSent) return void res.destroy();
    const code = disconnect.signal.aborted
      ? "STOPPED"
      : timeout.aborted
        ? "TIMEOUT"
        : err instanceof MediaError
          ? err.code
          : "SOURCE_FAILED";
    res.status(status[code]).json({ code });
  } finally {
    clearInterval(stop);
    res.off("close", close);
    if (directory)
      await rm(directory, { force: true, recursive: true, maxRetries: 2 }).catch(() =>
        logger.warn("Media export cleanup failed"),
      );
    release?.();
  }
});
export default router;
