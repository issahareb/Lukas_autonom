// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * The operator's monthly allowance for work that Lukas starts alone. An
 * installation without a row, or without an amount, has not approved any.
 * Amounts are micro-USD, one millionth of a dollar.
 */
export const workBudgetTable = pgTable("lukas_work_budget", {
  id: integer("id").primaryKey().default(1),
  monthlyMicrousd: bigint("monthly_microusd", { mode: "number" }),
  dailyMicrousd: bigint("daily_microusd", { mode: "number" }),
  /** For models on the own machine. They are never paid from the amounts above. */
  monthlyTokens: bigint("monthly_tokens", { mode: "number" }),
  /** Operator-entered prices per "provider:model", micro-USD per million tokens. */
  rates: jsonb("rates").$type<Record<string, { input: number; output: number }>>().notNull().default({}),
  /** The last state that was reported, so that a pause produces one message. */
  noticeKey: text("notice_key"),
  noticeId: integer("notice_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  check("lukas_work_budget_single", sql`${t.id} = 1`),
  check("lukas_work_budget_amounts", sql`${t.monthlyMicrousd} >= 0 AND ${t.dailyMicrousd} >= 0`),
]);

/** One row per request. The hold counts until the provider reports the usage. */
export const workChargesTable = pgTable("lukas_work_charges", {
  id: uuid("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  heldMicrousd: bigint("held_microusd", { mode: "number" }).notNull(),
  chargedMicrousd: bigint("charged_microusd", { mode: "number" }),
  /** Set for a model on the own machine. The amounts are 0 then. */
  heldTokens: bigint("held_tokens", { mode: "number" }),
  chargedTokens: bigint("charged_tokens", { mode: "number" }),
  /** "own" | "reported" | "operator" | "catalog" | "list" | "fallback" | "refused" */
  basis: text("basis"),
  settledAt: timestamp("settled_at", { withTimezone: true }),
}, (t) => [
  index("lukas_work_charges_created_idx").on(t.createdAt),
  check("lukas_work_charges_amounts", sql`${t.heldMicrousd} >= 0 AND ${t.chargedMicrousd} >= 0`),
]);
