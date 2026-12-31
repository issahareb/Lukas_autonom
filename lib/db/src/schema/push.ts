// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Phones that want to hear at once when something waits (artifacts/api-server/src/lib/push.ts). */
export const pushDevices = pgTable("lukas_push_devices", {
  ticket: text("ticket").primaryKey(),
  /** The newest approval and the newest notice this phone has heard of. */
  approvalId: integer("approval_id").notNull().default(0),
  noticeId: integer("notice_id").notNull().default(0),
  /** The conversation whose answer somebody waits for with a closed app. */
  followId: integer("follow_id"),
  followAfter: integer("follow_after").notNull().default(0),
  followSince: timestamp("follow_since", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
