// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * The core idea of the target architecture: The model decides WHAT it wants to do — whether it is
 * the DARF, decides deterministic code before it. So an approval record only applies to one call
 * with the same arguments (argumentsHash) and expires. If Lukas changes an argument, the hash no
 * longer fits and requires a new approval.
 */
export const approvals = pgTable("lukas_approvals", {
  tenantId: text("tenant_id").notNull().default("personal"),
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id"),
  tool: text("tool").notNull(),
  riskTier: text("risk_tier").notNull(),
  // SHA-256 on normalised arguments — approval is only for this.
  argumentsHash: text("arguments_hash").notNull(),
  // A reusable task grant must not survive changes to the MCP registration.
  policyRevision: text("policy_revision"),
  connectorScope: text("connector_scope"),
  // Readable version for the approval surface (short, without secrets).
  argumentsPreview: text("arguments_preview").notNull(),
  reason: text("reason"),
  // pending | allowed | denied | used | expired
  status: text("status").notNull().default("pending"),
  /*
   * How WIDE is a permit. "once" — that exact call with exactly those arguments. That was the only
   * case so far. "assigned" — same tool in THIS conversation until the window or number is used up.
   * WHY IT NEEDS IT: Operator hire a six-clip movie, and each call creates a new request in the
   * dashboard, six clicks for a decision they made once. After the third, you don't click carefully
   * anymore, but only quickly — and then the approval is no longer a check, but an obstacle that you
   * put away. WHY THEY LIKE THE ENG: tied to the entertainment (there is no autonomous run, so it
   * never works there), temporary, counted, and NEVER for R3.
   */
  geltung: text("geltung").notNull().default("einmal"),
  /** How many calls a release order still covers. */
  verbleibend: integer("verbleibend").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const insertApprovalSchema = createInsertSchema(approvals).omit({
  id: true,
  createdAt: true,
});

export type Approval = typeof approvals.$inferSelect;
export type InsertApproval = z.infer<typeof insertApprovalSchema>;
