// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, integer, text, boolean, timestamp, index, jsonb } from "drizzle-orm/pg-core";

/**
 * Globaler Not-Stopp. Genau eine Zeile (id = 1). Ueberlebt Neustarts und
 * Deploys — anders als eine Umgebungsvariable oder ein Wert im Speicher.
 * Solange aktiv: keine Werkzeuge mit Wirkung, keine selbst gestarteten Laeufe.
 */
export const notstoppTable = pgTable("lukas_notstopp", {
  id: integer("id").primaryKey().default(1),
  aktiv: boolean("aktiv").notNull().default(false),
  grund: text("grund").notNull().default(""),
  geaendertAt: timestamp("geaendert_at").defaultNow().notNull(),
});

/**
 * Aktionsbuch fuer Werkzeuge mit Aussenwirkung.
 *
 * Jede Ausfuehrung wird VORHER reserviert und NACHHER abgeschlossen. Bleibt
 * eine Reservierung offen (Absturz, Deploy mitten im Anruf), weiss niemand, ob
 * die Aktion passiert ist: Status "unklar". Dieselbe Aktion wird dann nicht
 * blind wiederholt, sondern erst nach Klaerung.
 */
export const aktionenTable = pgTable(
  "lukas_aktionen",
  {
    id: serial("id").primaryKey(),
    werkzeug: text("werkzeug").notNull(),
    fingerabdruck: text("fingerabdruck").notNull(),
    /** reserviert | erfolgreich | fehlgeschlagen | unklar | geklaert */
    status: text("status").notNull().default("reserviert"),
    ergebnis: text("ergebnis").notNull().default(""),
    unterhaltung: integer("unterhaltung"),
    prozess: text("prozess").notNull().default(""),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("lukas_aktionen_fp_idx").on(t.werkzeug, t.fingerabdruck),
    index("lukas_aktionen_status_idx").on(t.status),
  ],
);

export type Aktion = typeof aktionenTable.$inferSelect;

/**
 * Skills: wiederverwendbare Arbeitsanleitungen mit Progressive Disclosure.
 * Im Prompt stehen nur Name und Einzeiler; die Anleitung holt Lukas bei Bedarf.
 * Lukas darf Entwuerfe anlegen, aktiv werden sie erst durch Betreiber.
 */
export const skillsTable = pgTable(
  "lukas_skills",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    beschreibung: text("beschreibung").notNull(),
    anleitung: text("anleitung").notNull(),
    /** entwurf | probe | aktiv | archiviert */
    status: text("status").notNull().default("entwurf"),
    version: integer("version").notNull().default(1),
    nutzungen: integer("nutzungen").notNull().default(0),
    /** manuell | destilliert | import */
    herkunft: text("herkunft").notNull().default("manuell"),
    /** destilliert: Werkzeugsignatur und Laeufe; import: URL */
    quelle: jsonb("quelle").$type<Record<string, unknown>>().notNull().default({}),
    /** Hinweise fuer Betreiber (verdaechtige Stellen, schwache Quote) */
    warnungen: jsonb("warnungen").$type<string[]>().notNull().default([]),
    /** Laeufe der letzten 30 Tage, in denen der Skill gelesen wurde */
    erfolge: integer("erfolge").notNull().default(0),
    fehlschlaege: integer("fehlschlaege").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("lukas_skills_name_idx").on(t.name)],
);

/**
 * Daueraufträge: wiederkehrende Arbeit mit Zeitzone ("werktags 8:30 Posteingang
 * sichten"). Der Plan ist strukturiert, kein freier Cron-Text: pruefbar und
 * ohne Ueberraschungen bei der Sommerzeit.
 */
export const dauerauftraegeTable = pgTable(
  "lukas_dauerauftraege",
  {
    id: serial("id").primaryKey(),
    titel: text("titel").notNull(),
    auftrag: text("auftrag").notNull(),
    /** {"art":"taeglich"|"werktags"|"woechentlich"|"intervall","zeit":"HH:MM","tage":[1..7],"minuten":n} */
    plan: jsonb("plan").$type<{ art: string; zeit?: string; tage?: number[]; minuten?: number }>().notNull(),
    zeitzone: text("zeitzone").notNull().default("Europe/Berlin"),
    aktiv: boolean("aktiv").notNull().default(true),
    naechsterLauf: timestamp("naechster_lauf", { withTimezone: true }).notNull(),
    letzterLauf: timestamp("letzter_lauf", { withTimezone: true }),
    letzterStatus: text("letzter_status").notNull().default(""),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("lukas_dauerauftraege_faellig_idx").on(t.aktiv, t.naechsterLauf)],
);

/**
 * Checkpoints autonomer Laeufe: jeder Werkzeugschritt wird festgehalten, damit
 * ein unterbrochener Lauf weiss, was schon erledigt ist, statt von vorn zu beginnen.
 */
export const laufSchritteTable = pgTable(
  "lukas_lauf_schritte",
  {
    id: serial("id").primaryKey(),
    episode: integer("episode").notNull(),
    schritt: integer("schritt").notNull(),
    werkzeug: text("werkzeug").notNull(),
    ok: boolean("ok").notNull(),
    kurz: text("kurz").notNull().default(""),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("lukas_lauf_schritte_episode_idx").on(t.episode)],
);
