// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { uuid, boolean, index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * If you're allowed to talk to Lukas, a phone line is open: any number in the world can choose, so
 * without a list, any caller operator would have private agents and a merit in his ear. So the
 * caller's number decides WHAT Lukas he gets — not whether anyone is ranking at all — in the
 * database, not in an environment variable, because operator should be able to maintain numbers in
 * the dashboard without re-installing.
 */
export const telefonNummern = pgTable(
  "lukas_telefon_nummern",
  {
    id: serial("id").primaryKey(),

    /*
     * Just digits, without +, spaces or hyphens. Same normalization as WhatsApp: SIP providers
     * deliver the same number as "+4915112345678", as "004915113345678" and as
     * "sip:4915114345678@...".
     */
    nummer: text("nummer").notNull(),
    name: text("name").notNull().default(""),

    /*
     * private = full access with merit, goals, diary. public = same Lukas as on the website, without
     * everything private. blocked = rejected before a session arises.
     */
    stufe: text("stufe").notNull().default("oeffentlich"),

    /** Can Luke call this number on his own? */
    darfAngerufenWerden: boolean("darf_angerufen_werden").notNull().default(false),
    aufnahmeZustimmung: boolean("aufnahme_zustimmung").notNull().default(false),
    aufnahmeQuelle: text("aufnahme_quelle").notNull().default(""),
    aufnahmeBestaetigtAm: timestamp("aufnahme_bestaetigt_am", { withTimezone: true }),
    mithoerenZustimmung: boolean("mithoeren_zustimmung").notNull().default(false),
    mithoerenQuelle: text("mithoeren_quelle").notNull().default(""),
    mithoerenBestaetigtAm: timestamp("mithoeren_bestaetigt_am", { withTimezone: true }),

    notiz: text("notiz").notNull().default(""),
    zuletztGesehen: timestamp("zuletzt_gesehen", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Every incoming call is searched for exactly that — and the caller is waiting on the line while
    // we search.
    index("lukas_telefon_nummer_idx").on(t.nummer),
  ],
);

/*
 * Every call, incoming and outgoing, and when you're on open, that's not a statistic, it's the only
 * way to see WHO called — and whether someone is trying the number.
 */
export const telefonAnrufe = pgTable("lukas_telefon_anrufe", {
  id: serial("id").primaryKey(),
  richtung: text("richtung").notNull(), // eingehend | ausgehend
  nummer: text("nummer").notNull(),
  /** Rejected | Failed | Rejected */
  ergebnis: text("ergebnis").notNull(),
  stufe: text("stufe").notNull().default("oeffentlich"),
  /** Why Lukas called — only for outgoing calls. */
  anlass: text("anlass").notNull().default(""),
  detail: text("detail").notNull().default(""),
  executionId: uuid("execution_id").unique(),
  kontextId: text("kontext_id").unique(),
  providerSid: text("provider_sid").unique(),
  sipSid: text("sip_sid"),
  zielStatus: text("ziel_status").notNull().default(""),
  sipStatus: text("sip_status").notNull().default(""),
  liveBereit: boolean("live_bereit").notNull().default(false),
  conversationId: integer("conversation_id"),
  dauer: integer("dauer"),
  /** Snapshot of the consent filed before the vote. */
  aufnahmeZustimmung: boolean("aufnahme_zustimmung").notNull().default(false),
  aufnahmeQuelle: text("aufnahme_quelle").notNull().default(""),
  aufnahmeBestaetigtAm: timestamp("aufnahme_bestaetigt_am", { withTimezone: true }),
  mithoerenZustimmung: boolean("mithoeren_zustimmung").notNull().default(false),
  mithoerenQuelle: text("mithoeren_quelle").notNull().default(""),
  mithoerenBestaetigtAm: timestamp("mithoeren_bestaetigt_am", { withTimezone: true }),
  aufnahmeStatus: text("aufnahme_status").notNull().default("aus"),
  aufnahmeSid: text("aufnahme_sid"),
  aufnahmeAccountSid: text("aufnahme_account_sid"),
  aufnahmeDauer: integer("aufnahme_dauer"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertTelefonNummerSchema = createInsertSchema(telefonNummern).omit({
  id: true,
  createdAt: true,
  zuletztGesehen: true,
});

export type TelefonNummer = typeof telefonNummern.$inferSelect;
export type InsertTelefonNummer = z.infer<typeof insertTelefonNummerSchema>;
export type TelefonAnruf = typeof telefonAnrufe.$inferSelect;

/** Durable, consent-scoped speech history; removing the contact removes its history. */
export const telefonGedaechtnis = pgTable("lukas_telefon_gedaechtnis", {
  sessionId: text("session_id").primaryKey(),
  kontaktId: integer("kontakt_id").notNull().references(() => telefonNummern.id, { onDelete: "cascade" }),
  nummer: text("nummer").notNull(),
  sichtbarkeit: text("sichtbarkeit").notNull(),
  richtung: text("richtung").notNull(),
  transkript: text("transkript").notNull().default(""),
  revision: integer("revision").notNull().default(0),
  vollstaendig: boolean("vollstaendig").notNull().default(false),
  zustimmungAm: timestamp("zustimmung_am", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_telefon_gedaechtnis_kontakt_idx").on(t.kontaktId, t.updatedAt)]);

/** Business request notes only, separate from opt-in recordings/contact history. */
export const telefonAnfragen = pgTable("lukas_telefon_anfragen", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().unique(),
  kontextId: text("kontext_id"),
  nummer: text("nummer").notNull().default(""),
  status: text("status").notNull().default("neu"),
  kategorie: text("kategorie").notNull().default("unklar"),
  zusammenfassung: text("zusammenfassung").notNull().default(""),
  details: text("details").notNull().default("{}"),
  weitergabe: text("weitergabe").notNull().default("offen"),
  auswertung: text("auswertung").notNull().default("laeuft"),
  notiz: text("notiz").notNull().default(""),
  emailStatus: text("email_status").notNull().default("ausstehend"),
  revision: integer("revision").notNull().default(0),
  beendetAm: timestamp("beendet_am", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_telefon_anfragen_datum_idx").on(t.createdAt)]);

/** Scheduled calls are work, not memories. Persist before acknowledging. */
export const rueckrufe = pgTable("lukas_rueckrufe", {
  id: text("id").primaryKey(),
  kontaktId: integer("kontakt_id").references(() => telefonNummern.id, { onDelete: "set null" }),
  nummer: text("nummer").notNull(),
  anlass: text("anlass").notNull(),
  faelligAm: timestamp("faellig_am", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("geplant"),
  conversationId: integer("conversation_id"),
  ergebnis: text("ergebnis").notNull().default(""),
  anrufId: text("anruf_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("lukas_rueckrufe_faellig_idx").on(t.status,t.faelligAm)]);

// One operator per Personal installation. This setting never grants access.
export const phoneInboxSettings = pgTable("lukas_phone_inbox_settings", {
  id: integer("id").primaryKey().default(1),
  personalNumber: text("personal_number"),
});
