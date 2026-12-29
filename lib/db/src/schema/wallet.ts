// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/*
 * Sign-ins, cards and addresses that Lukas may use without reading them. One encrypted value per
 * entry holds all of its fields. The columns beside it are what a list may show: a user name, the
 * last four digits, a town.
 */
export const walletTable = pgTable(
  "lukas_wallet",
  {
    tenantId: text("tenant_id").notNull().default("personal"),
    revision: uuid("revision").notNull().defaultRandom(),
    id: serial("id").primaryKey(),
    art: text("art").notNull().$type<"anmeldung" | "karte" | "adresse">(),
    titel: text("titel").notNull(),
    /** The website a sign-in belongs to. Its password is never typed anywhere else. */
    domain: text("domain"),
    /** The browser session of a sign-in. Same session, same account. */
    sitzung: text("sitzung"),
    anzeige: text("anzeige").notNull().default(""),
    /** iv:authTag:ciphertext of a JSON object with every field. */
    geheim: text("geheim").notNull(),
    quelle: text("quelle").notNull().default("betreiber").$type<"betreiber" | "lukas">(),
    zuletztBenutzt: timestamp("zuletzt_benutzt", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("lukas_wallet_sitzung_idx").on(t.tenantId, t.sitzung),
    index("lukas_wallet_art_idx").on(t.art),
    check("lukas_wallet_art", sql`${t.art} IN ('anmeldung', 'karte', 'adresse')`),
    check("lukas_wallet_anmeldung", sql`${t.art} <> 'anmeldung' OR (${t.domain} IS NOT NULL AND ${t.sitzung} IS NOT NULL)`),
  ],
);

/** The code that opens values in the dashboard. Only its hash is stored. */
export const walletCodeTable = pgTable(
  "lukas_wallet_code",
  {
    tenantId: text("tenant_id").primaryKey().default("personal"),
    id: integer("id").notNull().default(1),
    hash: text("hash").notNull(),
    fehlversuche: integer("fehlversuche").notNull().default(0),
    gesperrtBis: timestamp("gesperrt_bis", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [check("lukas_wallet_code_single", sql`${t.id} = 1`)],
);
export type WalletRow = typeof walletTable.$inferSelect;
