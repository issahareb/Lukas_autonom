// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, integer, text, boolean, timestamp, index, jsonb } from "drizzle-orm/pg-core";

/**
 * Global emergency stop. Exactly one row (id = 1). Survives restarts and deploys — unlike an
 * environment variable or value in memory. As long as active: no tools with effect, no self-started
 * runs.
 */
export const notstoppTable = pgTable("lukas_notstopp", {
  id: integer("id").primaryKey().default(1),
  aktiv: boolean("aktiv").notNull().default(false),
  grund: text("grund").notNull().default(""),
  geaendertAt: timestamp("geaendert_at").defaultNow().notNull(),
});

/**
 * Action book for external tools. Each execution is reserved BEFORE and completed AFTER. If a
 * reservation remains open (crash, deploy in the middle of the call), no one knows if the action
 * happened: status "unclear". The same action is then not repeated blindly, but only after
 * clarification.
 */
export const aktionenTable = pgTable(
  "lukas_aktionen",
  {
    id: serial("id").primaryKey(),
    werkzeug: text("werkzeug").notNull(),
    fingerabdruck: text("fingerabdruck").notNull(),
    /** reserved | successful | failed | unclear | clarified */
    status: text("status").notNull().default("reserviert"),
    ergebnis: text("ergebnis").notNull().default(""),
    unterhaltung: integer("unterhaltung"),
    prozess: text("prozess").notNull().default(""),
    /** A null value is an older action whose handoff is unknown. */
    dispatchPhase: text("dispatch_phase"),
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
 * Skills: reusable work instructions with Progressive Disclosure. The prompt is just name and
 * one-liner; the instructions get Lukas if necessary. Lukas is allowed to create designs, they only
 * become active by operator.
 */
export const skillsTable = pgTable(
  "lukas_skills",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    beschreibung: text("beschreibung").notNull(),
    anleitung: text("anleitung").notNull(),
    /** design | probe | active | archived */
    status: text("status").notNull().default("entwurf"),
    version: integer("version").notNull().default(1),
    nutzungen: integer("nutzungen").notNull().default(0),
    /** Manual | Distilled | import */
    herkunft: text("herkunft").notNull().default("manuell"),
    /** distilled: tool signature and barrels; import: URL */
    quelle: jsonb("quelle").$type<Record<string, unknown>>().notNull().default({}),
    /** Operator information (decimal digits, low rate) */
    warnungen: jsonb("warnungen").$type<string[]>().notNull().default([]),
    /** Runs of the last 30 days the skill was read */
    erfolge: integer("erfolge").notNull().default(0),
    fehlschlaege: integer("fehlschlaege").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("lukas_skills_name_idx").on(t.name)],
);

/**
 * Standing orders: recurring work with time zone ("view weekdays 8:30 inbox"). The plan is
 * structured, no free cron text: auditable and without surprises at daylight saving time.
 */
export const dauerauftraegeTable = pgTable(
  "lukas_dauerauftraege",
  {
    id: serial("id").primaryKey(),
    titel: text("titel").notNull(),
    auftrag: text("auftrag").notNull(),
    /** {"art":"days"|"workdays" | "each weekday" | "interval", "time":"HH:MM", "days":[1..7],"minutes":n} */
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
 * Checkpoints of autonomous runs: every tool step is recorded so that an interrupted run knows what
 * has already been done, instead of starting all over again.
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
