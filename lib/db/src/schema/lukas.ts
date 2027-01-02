// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, text, integer, real, timestamp, jsonb, boolean, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const lukasStatusTable = pgTable("lukas_status", {
  id: serial("id").primaryKey(),
  mood: text("mood").notNull().default("neutral"),
  energy: text("energy").notNull().default("normal"),
  obsession: text("obsession").notNull().default("nothing specific"),
  note: text("note").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/*
 * The state of the autonomous clock — over restarts. THE ONLASS: the idle brake was in the memory.
 * After each restart it was empty, and "first run after start" immediately triggered a full agent
 * run. On a day of a dozen deployments, that’s a dozen additional runs — each with soul, tools,
 * memories, and multiple rounds. And because a run itself changes goals and diary, the signature was
 * different after that, and the next regular bar was also running, and a brake that forgets every
 * time it restarts isn't one. Intentionally no table of its own with history: it is about the state
 * of now, not about its history.
 */
export const autonomieStandTable = pgTable("lukas_autonomie_stand", {
  id: serial("id").primaryKey(),
  /** When was last really walked. */
  letzterLauf: timestamp("letzter_lauf", { withTimezone: true }),
  /** Fingerprint of the world after this run. */
  stand: text("stand"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AutonomieStand = typeof autonomieStandTable.$inferSelect;

export const memoriesTable = pgTable("lukas_memories", {
  id: serial("id").primaryKey(),
  content: text("content").notNull(),
  category: text("category").notNull().default("personal"),
  importance: integer("importance").notNull().default(5),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  embedding: jsonb("embedding").$type<number[] | null>().default(null),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  contextSpace: text("context_space"),
  goalRefs: integer("goal_refs").array(),
  /** Versioning: a replaced memory is preserved as a story, but no longer applies. */
  gueltigBis: timestamp("gueltig_bis"),
  ersetztDurch: integer("ersetzt_durch"),
}, (t) => [
  // Memories for a graph node are searched via tags @> '["luessel"]'. On jsonb, without GIN, this is
  // a full run.
  index("lukas_memories_space_idx").on(t.contextSpace, t.id),
  index("lukas_memories_goals_idx").using("gin", t.goalRefs),
  index("lukas_memories_tags_idx").using("gin", t.tags),
  index("lukas_memories_kategorie_idx").on(t.category),
]);

export const goalsTable = pgTable("lukas_goals", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("active"),
  progress: text("progress").notNull().default("just started"),
  /** Mission contract: where "completed" is verifiably recognized, but without proof no completed. */
  erledigtWenn: text("erledigt_wenn").notNull().default(""),
  nachweis: text("nachweis").notNull().default(""),
  /** Who wanted it: "betreiber" or "lukas". Empty for old goals nobody can tell it for. */
  herkunft: text("herkunft").notNull().default(""),
  /** Short name of the agent who works on it. Empty: Lukas himself. */
  agent: text("agent"),
  /** The sections of the goal, see goal-steps.ts. Empty: not divided. */
  schritte: jsonb("schritte").$type<unknown[]>(),
  fragen: jsonb("fragen").$type<unknown[]>().notNull().default([]),
  /** Same shape as a standing order. Empty: Lukas picks it up between conversations. */
  plan: jsonb("plan").$type<{ art: string; zeit?: string; tage?: number[]; minuten?: number }>(),
  zeitzone: text("zeitzone").notNull().default("Europe/Berlin"),
  naechsterLauf: timestamp("naechster_lauf", { withTimezone: true }),
  letzterLauf: timestamp("letzter_lauf", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("lukas_goals_faellig_idx").on(t.naechsterLauf).where(sql`plan IS NOT NULL`)]);

/** What a run for a goal brought. `erreicht` holds the evidence when the agent considers it achieved. */
export const goalReportsTable = pgTable("lukas_ziel_berichte", {
  id: serial("id").primaryKey(),
  goalId: integer("goal_id").notNull().references(() => goalsTable.id, { onDelete: "cascade" }),
  agent: text("agent"),
  status: text("status").notNull(),
  text: text("text").notNull(),
  erreicht: text("erreicht").notNull().default(""),
  /** Counted from 1. Empty: the goal as a whole. */
  schritt: integer("schritt"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_ziel_berichte_goal_idx").on(t.goalId, t.id)]);

/**
 * Target balance: which work allowances (consumption contractions, root_id) have worked on a target,
 * which results in what a target has cost (tokens, model time, work allowance) — as a basis for
 * weighing the benefits and effort of a self-set target against each other.
 */
export const zielArbeitTable = pgTable("lukas_ziel_arbeit", {
  id: serial("id").primaryKey(),
  goalId: integer("goal_id").notNull(),
  rootId: text("root_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("lukas_ziel_arbeit_ziel_root_idx").on(t.goalId, t.rootId)]);

export const diaryTable = pgTable("lukas_diary", {
  id: serial("id").primaryKey(),
  content: text("content").notNull(),
  mood: text("mood").notNull().default("neutral"),
  energy: text("energy").notNull().default("normal"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const mediaJobsTable = pgTable("lukas_media_jobs", {
  id: serial("id").primaryKey(),
  requestId: text("request_id"),
  model: text("model").notNull(),
  prompt: text("prompt").notNull(),
  vision: text("vision"),
  status: text("status").notNull().default("pending"),
  resultUrl: text("result_url"),
  mediaType: text("media_type").notNull().default("image"),
  // Before, the error landed only in console.error and the job had failed without error — you just
  // saw THAT it went wrong, never why.
  error: text("error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Emotional archive: each emotional event is permanently stored – this creates current mood (with
// decay) and long-term character.
export const emotionsTable = pgTable("lukas_emotions", {
  id: serial("id").primaryKey(),
  emotion: text("emotion").notNull(),
  valence: real("valence").notNull(), // -1 (sehr negativ) … +1 (sehr positiv)
  intensity: real("intensity").notNull(), // 0 … 1
  cause: text("cause").notNull(),
  source: text("source").notNull().default("chat"), // chat|goal|trading|media|tool|reflection|moltbook
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type CharacterTraits = {
  confidence: number;
  warmth: number;
  guardedness: number;
  playfulness: number;
  ambition: number;
};

export const characterTable = pgTable("lukas_character", {
  id: serial("id").primaryKey(),
  traits: jsonb("traits").$type<CharacterTraits>().notNull(),
  selfImage: text("self_image").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Chat/Public Chat/Custom LLM/TTS/Voice Session error log — visible in the dashboard (GET
// /api/lukas/debug-log) in the DB instead of just in memory, so that it can survive Railway
// redeploys (which happen with each variable change).
export const debugLogTable = pgTable("lukas_debug_log", {
  id: serial("id").primaryKey(),
  scope: text("scope").notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertMemorySchema = createInsertSchema(memoriesTable).omit({ id: true, createdAt: true });
export const insertGoalSchema = createInsertSchema(goalsTable).omit({ id: true, createdAt: true, updatedAt: true });
export const insertDiarySchema = createInsertSchema(diaryTable).omit({ id: true, createdAt: true });
export const insertMediaJobSchema = createInsertSchema(mediaJobsTable).omit({ id: true, createdAt: true, updatedAt: true });

export const insertEmotionSchema = createInsertSchema(emotionsTable).omit({ id: true, createdAt: true });

export type EmotionRow = typeof emotionsTable.$inferSelect;
export type CharacterRow = typeof characterTable.$inferSelect;
export type Memory = typeof memoriesTable.$inferSelect;
export type Goal = typeof goalsTable.$inferSelect;
export type DiaryEntry = typeof diaryTable.$inferSelect;
export type MediaJob = typeof mediaJobsTable.$inferSelect;
export type LukasStatusRow = typeof lukasStatusTable.$inferSelect;
export type DebugLogRow = typeof debugLogTable.$inferSelect;

/*
 * Until now, the power consumption was only in memory (model-client.ts) and was gone after every
 * restart — and Railway restarts with every variable change. This did not answer the question "how
 * much cost today", and certainly not a daily budget: it would have started from zero again for each
 * deployment. Small enough that no one has to clean it up, and the very variance in which you can
 * later see WHAT model was expensive.
 */
export const tageskostenTable = pgTable(
  "lukas_tageskosten",
  {
    id: serial("id").primaryKey(),
    /** ISO date in UTC, e.g. "2026-08-29". */
    tag: text("tag").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    quelle: text("quelle").notNull().default("unzugeordnet"),
    aufrufe: integer("aufrufe").notNull().default(0),
    rein: integer("rein").notNull().default(0),
    raus: integer("raus").notNull().default(0),
    ausCache: integer("aus_cache").notNull().default(0),
    inCache: integer("in_cache").notNull().default(0),
    aktualisiert: timestamp("aktualisiert").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("lukas_tageskosten_tag_modell_quelle_idx").on(t.tag, t.provider, t.model, t.quelle)],
);

export type Tageskosten = typeof tageskostenTable.$inferSelect;

/*
 * With SMS, the protection is in the message table itself (each line is created before the shipment
 * and acts as a reservation). For everything else with external effect, there was nothing: if the
 * connection breaks off after sending an e-mail, the agent considers the call to have failed and
 * sends it again. The unique index of the (art, fingerprint) is the actual mechanism: the insertion
 * attempt IS the reservation. Two simultaneous moves can not both win — one gets the conflict error
 * and knows that the other is already on. A reading-then-writing would have lost exactly this race.
 */
export const versandTable = pgTable(
  "lukas_versand",
  {
    id: serial("id").primaryKey(),
    /** email | mcp | ... — so that fingerprints of different species never meet. */
    art: text("art").notNull(),
    fingerabdruck: text("fingerabdruck").notNull(),
    actionId: integer("action_id"),
    envelopeProof: jsonb("envelope_proof"),
    /** What came out the first time - is returned on a repetition. */
    ergebnis: text("ergebnis").notNull().default(""),
    erledigt: boolean("erledigt").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("lukas_versand_idx").on(t.art, t.fingerabdruck)],
);

export type Versand = typeof versandTable.$inferSelect;
