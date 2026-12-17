// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { boolean, date, index, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

/*
 * Faktenpruefung fuer Kundengespraeche (Website-Chat, Telefon).
 *
 * Eine Zeile je Satz, der eine Zahl mit Preis-, Prozent- oder Fristbezug
 * enthielt, die weder im freigegebenen Wissen noch in den Worten des
 * Gegenuebers stand. Gespeichert wird nur Lukas' eigener Satz, nie die
 * Nachricht des Besuchers oder Anrufers.
 *
 * ersetzt=true: der Satz ging so nicht hinaus (Chat).
 * ersetzt=false: er war schon gesprochen (Telefon) und steht zur Nachkontrolle
 * im Tagesbericht.
 */
export const faktenpruefung = pgTable("lukas_faktenpruefung", {
  id: serial("id").primaryKey(),
  kanal: text("kanal").notNull(),
  satz: text("satz").notNull(),
  fehlend: text("fehlend").notNull(),
  ersetzt: boolean("ersetzt").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_faktenpruefung_datum_idx").on(t.createdAt)]);

/** Wie viele Antworten je Kanal und Tag ohne Freigabe hinausgingen. Nur Zaehler, kein Inhalt. */
export const kanalAntworten = pgTable("lukas_kanal_antworten", {
  tag: date("tag").notNull(),
  kanal: text("kanal").notNull(),
  antworten: integer("antworten").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.tag, t.kanal] })]);

/*
 * Der Tagesbericht, einmal je Tag erzeugt und dann unveraendert.
 * Der Primaerschluessel ist zugleich die Sperre gegen Doppelberichte, wenn
 * mehrere Instanzen laufen.
 */
export const tagesberichte = pgTable("lukas_tagesberichte", {
  tag: date("tag").primaryKey(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
