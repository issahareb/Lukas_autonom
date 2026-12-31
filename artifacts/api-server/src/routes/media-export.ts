// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { join } from "node:path";
import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { attachments, db } from "@workspace/db";
import { and, eq, isNull } from "drizzle-orm";
import { CHUNKED_VIDEO, checkedInline, videoBytes } from "../lib/attachment-video";
import { MAX_VIDEO_BYTES } from "../lib/media-capacity";
import { emergencyStopActive } from "../lib/emergency-stop-state";
import { MediaError } from "../lib/media-source";
import { exportMedia } from "../lib/media-export-handler";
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

// Private owner API only. No chat model tool or durable copy of the output.
router.post("/media/export", limit, (req, res) => exportMedia(req, res, {
  stopped: emergencyStopActive,
  fromDraft,
  cleanupFailed: () => logger.warn("Media export cleanup failed"),
}));
export default router;
