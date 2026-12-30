// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { bigint, check, date, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Free tokens of OpenAI used on one day. Only numbers: what was sent is never kept. */
export const freeTokens = pgTable("lukas_free_tokens", {
  day: date("day").notNull(), pot: text("pot").notNull(),
  tokens: bigint("tokens", { mode: "number" }).notNull(),
}, (t) => [primaryKey({ columns: [t.day, t.pot] }), check("lukas_free_tokens_tokens_check", sql`${t.tokens} >= 0`)]);
