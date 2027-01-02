// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

import { conversations } from "./conversations";

/**
 * One step behind an answer: which tool, what, what came back. In the chat, this was only done as "[
 * execute_command]" and was gone after reloading. Operator wants to see what Lukas actually did —
 * what order he gave, what he asked a subagent, and what he answered. For that, it has to survive
 * the site, so it's the message.
 */
export type ToolStep = {
  tool: string;
  /** Arguments, cut short. */
  input: string;
  /** Result, cut short. */
  result: string;
  ok: boolean;
  /** Duration in milliseconds. */
  ms: number;
};

/** The model behind the answer to a question. `auto`: Lukas chose it himself. */
export type MessageModel = { modell: string; denktiefe: string | null; auto: boolean; eigenerServer?: boolean;
  uses?: Array<{ index: number; modell: string; eigenerServer: boolean; denktiefe: string | null;
    purpose: string; status: string; reason?: string; tools?: string[] }>;
};

export const messages = pgTable("lukas_messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  steps: jsonb("steps").$type<ToolStep[]>(),
  /** The notice this message asks about. No reference: the question outlives the notice. */
  noticeId: integer("notice_id"),
  /** Only at questions, written while the answer comes into being. */
  modell: jsonb("modell").$type<MessageModel>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_messages_conversation_idx").on(t.conversationId, t.id)]);

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
  steps: true,
  noticeId: true,
  modell: true,
});

export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
