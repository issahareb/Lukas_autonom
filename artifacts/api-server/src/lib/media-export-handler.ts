// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Request, Response } from "express";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { reviewQueue, scratchAvailable } from "./media-capacity";
import { MediaError, hostedMediaLink, resolveMedia, type ExportCode } from "./media-source";
import { renderMedia, targets, type MediaTarget } from "./media-conversion";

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

// The hosted route cannot access Personal drafts. Callers supply their
// own stop check, and only the owner route can provide an attachment reader.
export async function exportMedia(req: Request, res: Response, options: {
  stopped: () => boolean | Promise<boolean>;
  cleanupFailed: () => void;
  fromDraft?: (id: number, conversation: number, dir: string, signal: AbortSignal) => Promise<string>;
}) {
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
  let checking = false;
  const stop = setInterval(async () => {
    if (checking || signal.aborted) return;
    checking = true;
    try {
      if (await options.stopped()) close();
    } catch { close(); }
    finally { checking = false; }
  }, 500);
  let directory: string | undefined;
  let release: (() => void) | null = null;
  try {
    if (!req.is("application/json")) throw new MediaError("INVALID_REQUEST");
    const request = parameters(req.body);
    if (!("url" in request) && !options.fromDraft) throw new MediaError("INVALID_REQUEST");
    if (await options.stopped()) throw new MediaError("STOPPED");
    if (!options.fromDraft && "url" in request && !hostedMediaLink(request.url))
      throw new MediaError("SOURCE_BLOCKED");
    release = await reviewQueue.acquire(signal);
    if (!release) throw new MediaError("BUSY");
    if (!(await scratchAvailable(768 * 1024 * 1024))) throw new MediaError("STORAGE");
    signal.throwIfAborted();
    if (await options.stopped()) throw new MediaError("STOPPED");
    directory = await mkdtemp(join(tmpdir(), "lukas-export-"));
    const input =
      "url" in request
        ? await resolveMedia(request.url, directory, signal, undefined, request.format)
        : await options.fromDraft!(request.attachmentId, request.conversationId, directory, signal);
    const output = await renderMedia(input, request.format, signal);
    signal.throwIfAborted();
    if (await options.stopped()) throw new MediaError("STOPPED");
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
        options.cleanupFailed(),
      );
    release?.();
  }
}
