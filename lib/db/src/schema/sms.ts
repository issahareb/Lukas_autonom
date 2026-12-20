// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, text, timestamp, index } from "drizzle-orm/pg-core";

/*
 * Sent and received text messages. Why a table at all: a text message is out as soon as it is out.
 * Without a protocol, no one knows afterwards what went to whom — neither operator nor Lukas. And
 * Lukas should remember next time that he has already written this number. `quelle` separates the
 * two ways consciously: from the dashboard operator himself typed, "lukas" means, he formulated it.
 * That is the most important difference in hindsight.
 */
export const smsNachrichten = pgTable(
  "lukas_sms",
  {
    id: serial("id").primaryKey(),
    /** Outside | In */
    richtung: text("richtung").notNull().default("raus"),
    nummer: text("nummer").notNull(),
    text: text("text").notNull(),
    /** dashboard | Luke | Answer */
    quelle: text("quelle").notNull().default("dashboard"),
    /** What ClickSend reported: SUCCESS, QUEUED, INVALID_RECIPIENT ... */
    status: text("status").notNull().default("offen"),
    /** Identifier at the provider to assign a delivery later. */
    anbieterId: text("anbieter_id"),
    /** Price according to the provider, as text — Waehrung is next to it. */
    preis: text("preis"),
    /*
     * The fingerprint of that message. The problem it's facing is that the text goes out, then the
     * net breaks, the agent thinks the call has failed and tries again. The recipient gets it twice,
     * and the provider is twice on the bill. Composed of number, text and source, with a time window
     * — the same message to the same number within a few minutes is very likely a repetition attempt
     * and not an intention. After the window she goes through again: "I am there" to send twice a
     * day must remain possible.
     */
    fingerabdruck: text("fingerabdruck"),
    fehler: text("fehler"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("lukas_sms_nummer_idx").on(t.nummer),
    index("lukas_sms_fingerabdruck_idx").on(t.fingerabdruck, t.createdAt),
  ],
);

export type SmsNachricht = typeof smsNachrichten.$inferSelect;
