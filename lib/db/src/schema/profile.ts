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
   * Operation settings from the dashboard: {heartbeatMin, resting timeMin, premiumAllowed,
   * providerChangeAllowed} (api-server lib/operation.ts).
   */
  betrieb: jsonb("betrieb").$type<{ herzschlagMin?: number; ruhetaktMin?: number; premiumErlaubt?: boolean; anbieterWechselErlaubt?: boolean }>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Profil = typeof profilTable.$inferSelect;

/*
 * Company knowledge: what Lukas is allowed to say to customers, callers and visitors. Separate from
 * the memories, because it is a different kind of knowledge: not experienced, but deposited by the
 * operator, and by default OEFFULLY (performances, prices, references, telephone briefings). Private
 * notes belong to the memory. `public=false` there is nevertheless — for internal company knowledge,
 * which only the private Lukas should see.
 */
export const firmenwissenTable = pgTable(
  "lukas_firmenwissen",
  {
    id: serial("id").primaryKey(),
    titel: text("titel").notNull(),
    inhalt: text("inhalt").notNull(),
    /** "company" | "offer" | "references" | "telephone" | "other" */
    bereich: text("bereich").notNull().default("sonstiges"),
    oeffentlich: boolean("oeffentlich").notNull().default(true),
    /** "text" | "datei" | "url" | "chat" | "import" */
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
