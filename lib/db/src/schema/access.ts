// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/*
 * Access data that Lukas can USE but not READ. Previously, it was only available as environment
 * variables: LUKAS_WEB_<SITZUNG>_USER and _PASS. This worked, but was practically unusable — for
 * each new page, operators had to be added to the platform, two variables created and re-deployed.
 * When you sign up once a month, nobody does; instead, you type it somewhere it doesn't belong,
 * THREE PROPERTIES, and the second is the one that makes this table exist at all: 1. The value is
 * here as AES-256 GCM cryptography, the key is in the environment, so a database print alone is
 * worthless — and Postgres departures are now moving into backups, error reports, and over
 * third-party lines. There's no way — no tool, no route, no view — that returns a plaintext value,
 * the surface showing WHAT page has access and under what name; changing means overwriting. If it
 * were readable, the API token would no longer be the key to Lukas, but to all accounts Lukas uses.
 * The placeholder in the step plan is called {{<FELD>}} — so the same procedure works for a PIN, an
 * API key, a customer number. That was Operator's real request: a principle that applies everywhere,
 * not a solution for Higgsfield. What is NOT written here is intention: the plain text does not
 * appear in any log, in any error message, in any model call. Lukas does not know the values — and
 * what he does not know can not elicit a prepared website from him.
 */
export const zugaenge = pgTable(
  "lukas_zugaenge",
  {
    id: serial("id").primaryKey(),
    /** The browser session, e.g. "higgsfield". Same session = same login. */
    sitzung: text("sitzung").notNull(),
    /** The placeholder name WITHOUT brackets: USER, PASSWORT, PIN, API_KEY ... */
    feld: text("feld").notNull(),
    /** iv:authTag:ciphertext, everything base64url. */
    geheim: text("geheim").notNull(),
    /** What that's good for — for Operator, not for Lukas. Never the secret itself. */
    notiz: text("notiz").notNull().default(""),
    /*
     * This is the only track there is, and it's worth more than it looks: an access that hasn't been
     * used in months, heard cleared — and one that's been used even though no one has commissioned
     * anything is an alarm.
     */
    zuletztBenutzt: timestamp("zuletzt_benutzt", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("lukas_zugaenge_sitzung_feld_idx").on(t.sitzung, t.feld)],
);

export type Zugang = typeof zugaenge.$inferSelect;
