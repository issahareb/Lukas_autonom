// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesAttachmentsMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { attachmentContent, positiveId, previewable } from "../lib/attachment-content";
import multer from "multer";
import { db } from "@workspace/db";
import { attachments, conversations } from "@workspace/db";
import { eq, isNull, and } from "drizzle-orm";
import { logger } from "../lib/logger";
import { recordDebugEvent } from "../lib/debug-log";

const router = Router();

// Consciously conservative: the file lands base64-encoded in Postgres (~33% markup) and images go as
// a data URL into the OpenAI request — larger uploads were expensive to rejected there.
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 5 },
});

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

// UPLOAD
router.post(
  "/attachments/:conversationId",
  upload.array("files", 5),
  async (req, res) => {
    try {
      const conversationId = positiveId(req.params.conversationId);
      if (!conversationId) {
        return void res.status(400).json({ error: localizedCopy.invalidConversationId });
      }
      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      if (!conv) return void res.status(404).json({ error: "Conversation not found" });

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) return void res.status(400).json({ error: localizedCopy.noFileReceived });

      let types: string[];
      try {
        types = files.map(file => attachmentContent(file.originalname, file.mimetype, file.buffer));
      } catch {
        return void res.status(400).json({error: "Invalid or incomplete file. Check its name, type and content."});
      }
      const rows = await db
        .insert(attachments)
        .values(
          files.map((f, index) => ({
            conversationId,
            filename: f.originalname.slice(0, 300),
            mimeType: types[index],
            sizeBytes: f.size,
            data: f.buffer.toString("base64"),
          })),
        )
        .returning();

      res.status(201).json(
        rows.map((r) => ({
          id: r.id,
          filename: r.filename,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          kind: attachmentKind(r.mimeType, r.filename),
          url: `/api/attachments/file/${r.id}`,
          createdAt: r.createdAt.toISOString(),
        })),
      );
    } catch (err) {
      logger.error({ err }, "Attachment upload error");
      recordDebugEvent("attachments/upload", err);
      const detail = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: "Upload fehlgeschlagen", detail });
    }
  },
);

// SOLVENCY FACTS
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
    res.send(Buffer.from(row.data, "base64"));
  } catch (err) {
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
      .select()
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

// LOESCHEN (re-select before sending)
router.delete("/attachments/file/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return void res.status(400).json({error:"Invalid attachment ID."});
    // Only not yet sent attachments are allowed to go – otherwise an already sent message would lose
    // its context afterwards.
    const deleted = await db
      .delete(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.messageId)))
      .returning();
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
