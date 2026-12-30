// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * Lukas' own staff. The six roles in the code are the basic equipment. What's in here is Lukas
 * himself — and that's the point: a team he thinks up for just one move and forgets afterwards is
 * not a team. If he notices that he has the same kind of assignment constantly, he should hire an
 * employee and be able to call him again next time. `tools` are the names of the tools that this
 * employee is allowed to use. What is not in it, he does not have — that is the whole difference
 * between a role and a second Lukas.
 */
export const subagentsTable = pgTable("lukas_subagents", {
  id: serial("id").primaryKey(),
  /** Short name for calling, small and without spaces. */
  slug: text("slug").notNull().unique(),
  /** As mentioned in the report. */
  name: text("name").notNull(),
  /** His mission—what he does and how he responds. */
  prompt: text("prompt").notNull(),
  tools: jsonb("tools").$type<string[]>().notNull().default([]),
  /** What Lukas hired him for. For the list he's looking at. */
  zweck: text("zweck"),
  /** Colour of his face, one of the names in agents.ts. */
  farbe: text("farbe").notNull().default("eis"),
  /** fast, general, reasoning or code. Empty: chosen by task. */
  profil: text("profil"),
  /** Questions to start with, offered in his chat. */
  vorschlaege: jsonb("vorschlaege").$type<string[]>().notNull().default([]),
  einsaetze: integer("einsaetze").notNull().default(0),
  zuletztGenutzt: timestamp("zuletzt_genutzt", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A conversation with one or several agents. Lukas takes part under the name "lukas". */
export const groupsTable = pgTable("lukas_gruppen", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  mitglieder: jsonb("mitglieder").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const groupMessagesTable = pgTable("lukas_gruppen_nachrichten", {
  id: serial("id").primaryKey(),
  gruppeId: integer("gruppe_id").notNull().references(() => groupsTable.id, { onDelete: "cascade" }),
  /** "user", "lukas" or the short name of an agent. */
  von: text("von").notNull(),
  /** Name at the time of writing, so old messages stay readable when an agent is gone. */
  name: text("name").notNull().default(""),
  text: text("text").notNull(),
  fehler: boolean("fehler").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("lukas_gruppen_nachrichten_gruppe_idx").on(t.gruppeId, t.id)]);

export const insertSubagentSchema = createInsertSchema(subagentsTable).omit({
  id: true,
  createdAt: true,
  einsaetze: true,
  zuletztGenutzt: true,
});

export type Subagent = typeof subagentsTable.$inferSelect;
export type InsertSubagent = z.infer<typeof insertSubagentSchema>;
