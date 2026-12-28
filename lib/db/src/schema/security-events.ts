// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { bigint, pgTable, text } from "drizzle-orm/pg-core";

// PostgreSQL triggers own all writes. The application never supplies a digest.
export const securityEvents = pgTable("lukas_security_events", {
  position: bigint("position", {mode:"bigint"}).primaryKey(),
  event: text("event").notNull(),
  digest: text("digest").notNull(),
});
