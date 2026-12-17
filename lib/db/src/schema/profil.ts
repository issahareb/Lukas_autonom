// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, integer, text, boolean, timestamp, index, jsonb } from "drizzle-orm/pg-core";

/*
 * Wer Lukas betreibt — eine Zeile, angelegt im Einrichtungsassistenten.
 *
 * Bis hierher stand der Betreiber im Code: sein Name in den Prompts, seine
 * Firma, seine Preise und Referenzen in eigenen Dateien. Jede neue
 * Installation haette damit die Daten einer fremden Person mitbekommen. Jetzt
 * steht im Code nur noch ein Platzhalter; was eingesetzt wird, steht hier.
 *
 * `eingerichtetAm` ist getrennt von den Daten: eine Installation kann
 * vorbelegte Angaben haben (LUKAS_EINRICHTUNG_IMPORT) und trotzdem noch durch
 * den Assistenten gehen.
 */
export const profilTable = pgTable("lukas_profil", {
  id: integer("id").primaryKey().default(1),
  name: text("name"),
  /** "selbststaendig" | "privat" */
  art: text("art"),
  firma: text("firma"),
  branche: text("branche"),
  website: text("website"),
  ort: text("ort"),
  kontaktEmail: text("kontakt_email"),
  /** Oeffentliche Geschaeftsnummer, die Lukas Anrufern nennen darf. */
  telefonOeffentlich: text("telefon_oeffentlich"),
  /** Freitext: was Lukas ueber seinen Betreiber wissen soll. */
  ueber: text("ueber"),
  eingerichtetAm: timestamp("eingerichtet_am", { withTimezone: true }),
  /**
   * Im Dashboard gewaehlte Modelle je Aufgabe, z. B.
   * { haupt: "anthropic:claude-opus-5", fast: "openai:gpt-6.3-luna" }.
   * Die API-Schluessel stehen NICHT hier, sondern beim Hoster.
   */
  modellwahl: jsonb("modellwahl").$type<Record<string, string>>(),
  /**
   * Betriebseinstellungen aus dem Dashboard:
   * { herzschlagMin, ruhetaktMin, premiumErlaubt, anbieterWechselErlaubt } (api-server lib/betrieb.ts).
   */
  betrieb: jsonb("betrieb").$type<{ herzschlagMin?: number; ruhetaktMin?: number; premiumErlaubt?: boolean; anbieterWechselErlaubt?: boolean }>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Profil = typeof profilTable.$inferSelect;

/*
 * Firmenwissen: was Lukas Kunden, Anrufern und Besuchern sagen darf.
 *
 * Getrennt von den Erinnerungen, weil es eine andere Art Wissen ist: nicht
 * erlebt, sondern vom Betreiber hinterlegt, und standardmaessig OEFFENTLICH
 * (Leistungen, Preise, Referenzen, Telefonbriefings). Private Notizen gehoeren
 * ins Gedaechtnis. `oeffentlich=false` gibt es trotzdem — fuer internes
 * Firmenwissen, das nur der private Lukas sehen soll.
 */
export const firmenwissenTable = pgTable(
  "lukas_firmenwissen",
  {
    id: serial("id").primaryKey(),
    titel: text("titel").notNull(),
    inhalt: text("inhalt").notNull(),
    /** "firma" | "angebot" | "referenzen" | "telefon" | "sonstiges" */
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
 * KI-Zugaenge, die im Dashboard bzw. im Einrichtungsassistenten verbunden
 * wurden: eigener Schluessel, Anmeldung (OpenRouter) oder lokaler Endpunkt.
 *
 * Der Schluessel liegt NUR verschluesselt hier (tresor.ts, AES-256-GCM).
 * Eine beim Hoster gesetzte Variable gewinnt immer; dann wird diese Zeile
 * nicht angewendet.
 *
 * id: "openai" | "anthropic" | "google" | "openrouter" | "endpunkt"
 */
export const kiZugaengeTable = pgTable("lukas_ki_zugaenge", {
  id: text("id").primaryKey(),
  /** "schluessel" | "anmeldung" | "lokal" */
  art: text("art").notNull(),
  geheim: text("geheim"),
  basisUrl: text("basis_url"),
  bezeichnung: text("bezeichnung"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export type KiZugang = typeof kiZugaengeTable.$inferSelect;
