// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { messages } from "./messages";
import { boolean, index, primaryKey, pgTable, text, timestamp, jsonb, integer } from "drizzle-orm/pg-core";
import { conversations } from "./conversations";

/** Private owner-only work journal. A tool result is not goal completion. */
export const arbeitsfortschritt = pgTable("lukas_arbeitsfortschritt", {
  scope: text("scope").primaryKey(),
  conversationId: integer("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
  auftrag: text("auftrag").notNull(),
  status: text("status").notNull(),
  schritte: jsonb("schritte").$type<Array<{
    id: string; werkzeug: string; eingabe: string; status: string; ergebnis?: string;
  }>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const activeChats = pgTable("lukas_active_chats", {
  conversationId: integer("conversation_id").primaryKey().references(()=>conversations.id,{onDelete:"cascade"}),
  questionId: integer("question_id").notNull().references(()=>messages.id,{onDelete:"cascade"}),
  budgetNote: text("budget_note"),
  turnKey: text("turn_key").notNull(),
  holder: text("holder").notNull(),
  options: jsonb("options").notNull(),
  cancelled: boolean("cancelled").notNull().default(false),
  due: timestamp("due",{withTimezone:true}).notNull(),
},t=>[index("lukas_active_chats_due").on(t.due)]);

export const chatRequestIds = pgTable("lukas_chat_request_ids", {
  conversationId: integer("conversation_id").notNull().references(()=>conversations.id,{onDelete:"cascade"}),
  turnKey: text("turn_key").notNull(),
  questionId: integer("question_id").notNull().references(()=>messages.id,{onDelete:"cascade"}),
},t=>[primaryKey({columns:[t.conversationId,t.turnKey]})]);
