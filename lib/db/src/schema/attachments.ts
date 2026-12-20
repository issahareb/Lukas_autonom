// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { bigint, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

import { conversations } from "./conversations";

/*
 * File attachments for private chat (images, PDFs, text files, video). The file is located as Base64
 * directly in Postgres instead of in S3/on the disk: Railway containers do not have a persistent
 * file system (after each Redeploy everything would be gone) and a bucket would have required
 * additional access data and setup of operator. With the applicable limits (see MAX_UPLOAD_BYTES in
 * routes/attachments.ts) this is completely unproblematic and does not require new infrastructure.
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
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertAttachmentSchema = createInsertSchema(attachments).omit({
  id: true,
  createdAt: true,
});

export type Attachment = typeof attachments.$inferSelect;
export type InsertAttachment = z.infer<typeof insertAttachmentSchema>;
