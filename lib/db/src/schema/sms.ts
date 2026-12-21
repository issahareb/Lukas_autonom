// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, integer, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { aktionenTable as actions } from "./emergency-stop";

/** Preserve the historical column names, fingerprints and send acknowledgements.
 * A provider delivery report is a separate observation, never a read receipt. */
export const smsNachrichten = pgTable(
  "lukas_sms",
  {
    id: serial("id").primaryKey(),
    richtung: text("richtung").notNull().default("raus"),
    nummer: text("nummer").notNull(),
    text: text("text").notNull(),
    quelle: text("quelle").notNull().default("dashboard"),
    status: text("status").notNull().default("offen"),
    anbieterId: text("anbieter_id"),
    preis: text("preis"),
    fingerabdruck: text("fingerabdruck"),
    fehler: text("fehler"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deliveryState: text("delivery_state"),
    deliveryCode: integer("delivery_code"),
    deliveryAt: timestamp("delivery_at", { withTimezone: true }),
    deliveryCheckedAt: timestamp("delivery_checked_at", { withTimezone: true }),
    // Owner notification for an outgoing alert or a separately identified incoming reply.
    deliveryNoticeId: integer("delivery_notice_id"),
    // Temporary, private wake-up only. Never derive an SMS outcome from this value.
    deliverySignal: text("delivery_signal"),
    // A local reminder delay does not represent a gateway observation.
    deliveryReminderMinutes: integer("delivery_reminder_minutes"),
    actionId: integer("action_id").references(() => actions.id, { onDelete: "set null" }),
  },
  (t) => [
    index("lukas_sms_nummer_idx").on(t.nummer),
    index("lukas_sms_fingerabdruck_idx").on(t.fingerabdruck, t.createdAt),
    index("lukas_sms_provider_idx").on(t.anbieterId),
    uniqueIndex("lukas_sms_action_idx").on(t.actionId),
  ],
);

export type SmsNachricht = typeof smsNachrichten.$inferSelect;
