import { pgTable, serial, integer, text, boolean, timestamp, index } from "drizzle-orm/pg-core";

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
