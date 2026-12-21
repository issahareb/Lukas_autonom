// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, text, integer, real, timestamp, jsonb, boolean, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Four-layer memory: Postgres is the source of truth Obsidian-Vault and Graphify are just generated
// views of it.

// Other agents Lukas knows (especially from Moltbook) — semantic memory
export const knownAgentsTable = pgTable("lukas_known_agents", {
  id: serial("id").primaryKey(),
  handle: text("handle").notNull(),
  platform: text("platform").notNull().default("moltbook"),
  firstSeen: timestamp("first_seen").defaultNow().notNull(),
  lastSeen: timestamp("last_seen").defaultNow().notNull(),
  trustScore: real("trust_score").notNull().default(0.5), // 0..1
  relationshipStrength: real("relationship_strength").notNull().default(0.1), // 0..1
  topics: jsonb("topics").$type<string[]>().notNull().default([]),
  notes: text("notes").notNull().default(""),
});

// Episodic memory: what is when concretely happens (immutable)
export const episodesTable = pgTable("lukas_episodes", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(), // moltbook_session | chat | reflection | trading
  summary: text("summary").notNull().default(""),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  endedAt: timestamp("ended_at"),
});

// Semantic memory: statements with source, confidence and evidence level. Evidence: 0=own thought,
// 1=own observation, 2=foreign assertion, 3=multiple-supported, 4=technically/empirically verified
export const claimsTable = pgTable("lukas_claims", {
  id: serial("id").primaryKey(),
  subject: text("subject").notNull(),
  predicate: text("predicate").notNull(),
  value: text("value").notNull(),
  confidence: real("confidence").notNull().default(0.35), // 0..1
  evidenceLevel: integer("evidence_level").notNull().default(2),
  sourceType: text("source_type").notNull().default("unknown"),
  sourceId: text("source_id"),
  observedAt: timestamp("observed_at").defaultNow().notNull(),
  lastVerifiedAt: timestamp("last_verified_at"),
  status: text("status").notNull().default("unverified"), // unverified|corroborated|verified|contradicted|retracted
  episodeId: integer("episode_id"),
  corroborations: integer("corroborations").notNull().default(1),
  embedding: jsonb("embedding").$type<number[] | null>().default(null),
}, (t) => [
  /*
   * The graph entry searches for entities on both sides of a statement, and the subject page is a
   * normal column. The value page must first be normalized (“example Studio” -> “example_studio”) —
   * without an expression index, this comparison would go through the table line by line and eat up
   * the sense of the targeted search again.
   */
  index("lukas_claims_subject_idx").on(t.subject),
  index("lukas_claims_wert_idx").on(
    sql`lower(regexp_replace(btrim(${t.value}), '\\s+', '_', 'g'))`,
  ),
  index("lukas_claims_episode_idx").on(t.episodeId),
]);

export type ActionOutcome = {
  responseReceived?: boolean;
  responseDelayMinutes?: number;
  engagementScore?: number;
  informationGain?: number;
  notes?: string;
};

// Actions + Results — Basis for learning from experience
export const memActionsTable = pgTable("lukas_actions", {
  id: serial("id").primaryKey(),
  episodeId: integer("episode_id"),
  type: text("type").notNull(), // comment | post | reply | upvote
  strategy: text("strategy"),
  target: text("target"), // z.B. Moltbook post_id oder Agent-Handle
  contentExcerpt: text("content_excerpt").notNull().default(""),
  outcome: jsonb("outcome").$type<ActionOutcome | null>().default(null),
  outcomeAt: timestamp("outcome_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Procedural memory: learned strategies with measured success
export const strategiesTable = pgTable("lukas_strategies", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  rule: text("rule").notNull().default(""),
  successScore: real("success_score").notNull().default(0.5), // 0..1
  sampleSize: integer("sample_size").notNull().default(0),
  active: boolean("active").notNull().default(true),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/*
 * Experiences: what Lukas did in fact — and whether it worked. That's the gap that his learning has
 * been hanging on. There is already a closed loop (action → result → success rate → next decision),
 * but it knows exactly four types of action, and all four are Moltbook. Everywhere else he does
 * something, it goes wrong, and next time he doesn't know about it: the same click on the same page,
 * the same search, the same command, so here's the cheapest and most honest thing that's coming up
 * anyway: every tool call with its output. No model call, no interpretation, nothing to think of —
 * just what happened. The key is the key. "browser_do" alone says nothing;
 * "browSer_do@higgsfield.ai" is an experience from which something follows. Therefore, each line
 * carries a context formed from the arguments — domain, repository, the first word of a command.
 */
export const erfahrungenTable = pgTable(
  "lukas_erfahrungen",
  {
    id: serial("id").primaryKey(),
    werkzeug: text("werkzeug").notNull(),
    // What was worked on: domain, repo, command name. blank, if the arguments don't give anything —
    // then only the tool counts.
    kontext: text("kontext").notNull().default(""),
    gelungen: boolean("gelungen").notNull(),
    // If it fails, the first line of reason. From this comes the useful part of the teaching: not
    // THAT it fails but WORAN.
    grund: text("grund").notNull().default(""),
    recallMode: text("recall_mode").$type<"recent" | "topic" | "paused">().notNull().default("recent"),
    recallRevision: integer("recall_revision").notNull().default(0),
    conversationId: integer("conversation_id"),
    episodeId: integer("episode_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("erfahrungen_schluessel_idx").on(t.werkzeug, t.kontext, t.createdAt)],
);

export type KnownAgent = typeof knownAgentsTable.$inferSelect;
export type Erfahrung = typeof erfahrungenTable.$inferSelect;
export type Episode = typeof episodesTable.$inferSelect;
export type Claim = typeof claimsTable.$inferSelect;
export type MemAction = typeof memActionsTable.$inferSelect;
export type Strategy = typeof strategiesTable.$inferSelect;
