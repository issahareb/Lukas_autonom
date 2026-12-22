// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const personalPlugins = pgTable("lukas_personal_plugins", {
  id: text("id").primaryKey(),
  secret: text("secret"),
  revision: integer("revision").notNull().default(0),
  stateDigest: text("state_digest"),
  verifier: text("verifier"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastRead: timestamp("last_read", { withTimezone: true }),
  rule: jsonb("rule"),
  review: jsonb("review"),
  pending: text("pending"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  checkFailed: boolean("check_failed"),
});

export const campaignActions = pgTable("lukas_campaign_actions", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  account: text("account").notNull(),
  campaign: text("campaign").notNull(),
  operation: text("operation").notNull(),
  detail: jsonb("detail").notNull(),
  outcome: text("outcome").notNull().default("unknown"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
