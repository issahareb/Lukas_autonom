// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const conversations = pgTable("lukas_conversations", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  // The newest message somebody has looked at. NULL: from before this was kept, never shown as unread.
  seen: integer("seen_message_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertConversationSchema = createInsertSchema(conversations).omit({
  id: true,
  createdAt: true,
});

export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = z.infer<typeof insertConversationSchema>;

// One time marker per durable scope. Do not retain source content or URLs.
export const sourceMarks = pgTable("lukas_source_marks", {
  scope: text("scope").primaryKey(),
  conversationId: integer("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
  lastRead: timestamp("last_read", { withTimezone: true }).notNull(),
});
