// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, text, jsonb, timestamp, bigint, integer } from "drizzle-orm/pg-core";

export const homeMetrics = pgTable("lukas_home_metrics", {
  feed: text("feed").primaryKey(),
  snapshot: jsonb("snapshot"),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  tokenDigest: text("token_digest"),
  sourceTime: bigint("source_time", { mode: "number" }),
  revision: integer("revision").notNull().default(0),
});
