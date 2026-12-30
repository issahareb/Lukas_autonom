// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, integer, text, boolean, timestamp, index, jsonb } from "drizzle-orm/pg-core";

/*
 * Who runs Lukas — a line created in the setup assistant. Up to now, the operator was in the code:
 * his name in the prompts, his company, his prices and references in his own files. Each new
 * installation would have the data of a stranger. Now only one placeholder is left in the code; what
 * is used is here. `set upAm' is separate from the data: an installation can have pre-set
 * information (LUKAS_EINRICHTUNG_IMPORT) and still go through the assistant.
 */
export const profilTable = pgTable("lukas_profil", {
  id: integer("id").primaryKey().default(1),
  name: text("name"),
  /** "Self-contained" | "private" */
  art: text("art"),
  firma: text("firma"),
  branche: text("branche"),
  website: text("website"),
  ort: text("ort"),
  kontaktEmail: text("kontakt_email"),
  /** Public business number that Lukas can call. */
  telefonOeffentlich: text("telefon_oeffentlich"),
  /** Free text: what Lukas should know about his operator. */
  ueber: text("ueber"),
  eingerichtetAm: timestamp("eingerichtet_am", { withTimezone: true }),
  /**
   * In the dashboard, models selected per task, e.g. { main: "anthropic:claude-opus-5", almost:
   * "openai:gpt-6.3-luna" }.
   */
  modellwahl: jsonb("modellwahl").$type<Record<string, string>>(),
  /**
   * Operation settings from the dashboard: {herzschlagMin, ruhetaktMin, premium, farbe}
   * (api-server lib/runtime-settings.ts). Older rows may hold further fields; they are ignored.
   */
  betrieb: jsonb("betrieb").$type<{ herzschlagMin?: number; ruhetaktMin?: number; premium?: string; premiumErlaubt?: boolean; farbe?: string }>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Profil = typeof profilTable.$inferSelect;

/*
 * Operator-managed company knowledge starts internal. Only explicitly shared
 * content is eligible for customer channels. Phone briefings stay phone-only.
 */
export const firmenwissenTable = pgTable(
  "lukas_firmenwissen",
  {
    id: serial("id").primaryKey(),
    titel: text("titel").notNull(),
    inhalt: text("inhalt").notNull(),
    /** "company" | "offer" | "references" | "telephone" | "other" */
    bereich: text("bereich").notNull().default("sonstiges"),
    oeffentlich: boolean("oeffentlich").notNull().default(false),
    /** "text" | "file" | "url" | "chat" | "import" */
    quelle: text("quelle").notNull().default("text"),
    quelleDetail: text("quelle_detail"),
    reihenfolge: integer("reihenfolge").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("lukas_firmenwissen_bereich_idx").on(t.bereich, t.reihenfolge)],
);

export type Firmenwissen = typeof firmenwissenTable.$inferSelect;

/*
 * AI trains connected in the dashboard or in the setup assistant: own key, open router or local
 * endpoint. A variable set at the hoster always wins; then this line is not applied. id: "openai" |
 * "anthropic" | "google" | "openrouter" | "endpoint"
 */
export const kiZugaengeTable = pgTable("lukas_ki_zugaenge", {
  id: text("id").primaryKey(),
  /** "Schluessel" | "Register" | "local" */
  art: text("art").notNull(),
  geheim: text("geheim"),
  basisUrl: text("basis_url"),
  bezeichnung: text("bezeichnung"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export type KiZugang = typeof kiZugaengeTable.$inferSelect;
