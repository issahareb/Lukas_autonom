// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/** The dashboard shows an immutable proposal. Only the operator can authorize publication
 * on a separate branch. The local decision never describes a merge or deployment. */
export type ProposalFile = {
  path: string;
  content: string;
  /** A known blob, a new file (null), or a historical proposal with no recorded comparison. */
  baseSha?: string | null;
};

export type ProposalSubmission = {
  repository: string;
  target: string | null;
  branch: string;
  commit: string;
};

export const codeProposals = pgTable("lukas_code_proposals", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id"),
  repo: text("repo").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  reasoning: text("reasoning").notNull().default(""),
  files: jsonb("files").$type<ProposalFile[]>().notNull(),
  baseCommit: text("base_commit"),
  baseBranch: text("base_branch"),
  /** Written before creating a reference. A published branch must match this commit. */
  submission: jsonb("submission").$type<ProposalSubmission>(),
  /** Observed results only. */
  branchName: text("branch_name"),
  pullRequestUrl: text("pull_request_url"),
  // pending | applying | uncertain | accepted | rejected | revision
  status: text("status").notNull().default("pending"),
  // Operators comment when sending back (or rejecting).
  comment: text("comment"),
  // Result of application: commit link or error message.
  appliedResult: text("applied_result"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

export const insertCodeProposalSchema = createInsertSchema(codeProposals).omit({
  id: true,
  createdAt: true,
});

export type CodeProposal = typeof codeProposals.$inferSelect;
export type InsertCodeProposal = z.infer<typeof insertCodeProposalSchema>;
