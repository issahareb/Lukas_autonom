// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { bigint, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

import { conversations } from "./conversations";

/*
 * Files for private chat. Small files keep their original inline Base64 format.
 * Large videos store a versioned marker plus ordered, independently decodable
 * chunks. A list or message link never needs the full video in memory.
 * messageId is deliberately nullable: the upload happens BEFORE the message exists (operator selects
 * files and then type). When sending, the attachments are assigned to the freshly created message.
 */
export const attachments = pgTable("lukas_attachments", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  messageId: integer("message_id"),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  data: text("data").notNull(),
  videoSha256: text("video_sha256"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertAttachmentSchema = createInsertSchema(attachments).omit({
  id: true,
  createdAt: true,
});

export type Attachment = typeof attachments.$inferSelect;
export type InsertAttachment = z.infer<typeof insertAttachmentSchema>;

export const attachmentChunks = pgTable("lukas_attachment_chunks", {
  attachmentId: integer("attachment_id").notNull().references(() => attachments.id, { onDelete: "cascade" }),
  chunkSha256: text("chunk_sha256"),
  part: integer("part").notNull(),
  data: text("data").notNull(),
}, t => [primaryKey({ columns: [t.attachmentId, t.part] })]);
