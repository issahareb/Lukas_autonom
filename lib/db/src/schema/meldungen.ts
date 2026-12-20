// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { boolean, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * What Lukas needs from Operator. First attempt was to message to the chat plus WhatsApp to the
 * phone. Both were wrong. The chat is a conversation — a message goes down there between messages,
 * and you don't see what's still open. And WhatsApp is an interruption that Operator didn't want. A
 * message has a state, and that's what it's about: it's OPEN until Operator responded. A separate
 * place with a number next to it shows at a glance whether Lukas is waiting for something – a chat
 * history does not.
 */
export const meldungen = pgTable("lukas_meldungen", {
  id: serial("id").primaryKey(),
  /** What it is about, it's also about the repetition ban. */
  betreff: text("betreff").notNull(),
  /** What he needs and why, formulated. */
  text: text("text").notNull(),
  dringend: boolean("dringend").notNull().default(false),
  /** When an urgent message was reported outside the dashboard (alarm). */
  alarmiertAt: timestamp("alarmiert_at"),
  /** Open | done */
  status: text("status").notNull().default("offen"),
  /*
   * Without them, the tab would be a dead end: Lukas asks, Operator checks, and Lukas never
   * experiences the answer.
   */
  antwort: text("antwort"),
  /** Whether Luke has already seen the answer. */
  gelesen: boolean("gelesen").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  erledigtAt: timestamp("erledigt_at", { withTimezone: true }),
  /** Explicit confirmation by the owner; age alone never resolves an issue. */
  geprueftAt: timestamp("geprueft_at", { withTimezone: true }),
});

export const insertMeldungSchema = createInsertSchema(meldungen).omit({
  id: true,
  createdAt: true,
  erledigtAt: true,
});

export type Meldung = typeof meldungen.$inferSelect;
export type InsertMeldung = z.infer<typeof insertMeldungSchema>;
