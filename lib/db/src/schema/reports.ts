// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { boolean, date, index, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

/*
 * Fact check for customer conversations (website chat, telephone), one line per sentence containing
 * a price, percentage or deadline reference figure that was neither in the shared knowledge nor in
 * the words of the other party. Only Lukas' own sentence is stored, never the message of the visitor
 * or caller. replaces=true: the sentence did not go out (chat). replaces=false: he was already
 * spoken (phone) and is for follow-up in the daily report.
 */
export const faktenpruefung = pgTable("lukas_faktenpruefung", {
  id: serial("id").primaryKey(),
  kanal: text("kanal").notNull(),
  satz: text("satz").notNull(),
  fehlend: text("fehlend").notNull(),
  ersetzt: boolean("ersetzt").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_faktenpruefung_datum_idx").on(t.createdAt)]);

/** How many responses per channel per day went out without permission. */
export const kanalAntworten = pgTable("lukas_kanal_antworten", {
  tag: date("tag").notNull(),
  kanal: text("kanal").notNull(),
  antworten: integer("antworten").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.tag, t.kanal] })]);

/*
 * The daily report, generated once per day and then unchanged, is also the primary lock against
 * double reports if several instances are running.
 */
export const tagesberichte = pgTable("lukas_tagesberichte", {
  tag: date("tag").primaryKey(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
