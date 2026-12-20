// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * Code proposition by Lukas. DOES EVOTE IN THE DASHBOARD, not on GitHub: the proposal is there in
 * understandable language, and operator does not have to change surface for a little something. That
 * was and remains the point. WRITING is different since the rebuild. Before, each file went to the
 * target branch individually through the Contents API, and two things went wrong, both of them
 * re-enacted: if file two failed, file one was already written — the repository was in a state that
 * no one had decided to do. And anyone who changed something on the same file between review and
 * writing was tacitly overwritten. Now: A commit with all files, on the recorded base commit as
 * parent, on its own branch, plus a pull request. Either it's all or nothing. And when the target
 * branch has moved on, the pull request reports the conflict — visible, instead of silent. Three
 * ways out: accepted -> a commit on your own branch + pull request rejected -> done, Lukas
 * experiences it revision -> goes back to Lukas with operator comment The data set is preserved in
 * any case. This makes it possible to understand later on what Lukas wanted to change about himself
 * when and why – in a system that rewrites itself, this is exactly the most important trace.
 */
export type ProposalFile = {
  path: string;
  content: string;
  /*
   * Blob-SHA of the file at the time of the proposal. Why this is necessary: content is always the
   * full new file content. If a proposal is accepted hours later and the file has changed in the
   * meantime, the acceptance tacitly overwrites the newer version – the proposal is written against
   * the old state. That's what happened: when you accepted, suggestion #3 removed a line that had
   * been added in the meantime, and no one noticed, and this SHA allows you to check that the file
   * is still the one that Lukas had in front of him. If it is missing (propositions made before this
   * change), no examination is possible – then at least it is said.
   */
  baseSha?: string | null;
};

export const codeProposals = pgTable("lukas_code_proposals", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id"),
  repo: text("repo").notNull(),
  title: text("title").notNull(),
  // In normal language, what happens when the operator accepts that, without any technical terms.
  summary: text("summary").notNull(),
  // Why Lukas pretends this - what problem he solved.
  reasoning: text("reasoning").notNull().default(""),
  // [{ path, content }] — content is always the FULL STATE new file content.
  files: jsonb("files").$type<ProposalFile[]>().notNull(),
  /*
   * The commit against which this proposal is written. The blob SHA per file tells you if ONE file
   * has changed. It's not enough to classify the change as a whole: it's been applied against the
   * current state, file by file. If you changed anything between exam and writing, you were
   * overwritten, and a fixed base commit becomes ONE commit with that parent, and if the target
   * branch continues, the pull request reports a conflict — visible, instead of silent.
   */
  baseCommit: text("base_commit"),
  // Branch and Pull Request that were created when accepting.
  branchName: text("branch_name"),
  pullRequestUrl: text("pull_request_url"),
  // pending | accepted | rejected | revision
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
