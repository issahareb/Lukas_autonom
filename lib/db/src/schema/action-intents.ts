// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { approvals } from "./approvals";
import { aktionenTable } from "./emergency-stop";

// One database per installation. The approval row holds the full human-visible
// payload. The intent stores immutable bindings only, never provider secrets.
export const actionIntents = pgTable(
  "lukas_action_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    approvalId: integer("approval_id")
      .notNull()
      .unique()
      .references(() => approvals.id),
    scope: text("scope").notNull(),
    principal: text("principal").notNull(),
    payloadHash: text("payload_hash").notNull(),
    effectKey: text("effect_key").notNull(),
    contractHash: text("contract_hash"),
    providerKey: uuid("provider_key").defaultRandom().notNull().unique(),
    revisionOf: uuid("revision_of"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("lukas_action_intent_scope").on(t.scope, t.principal)],
);

export const actionAttempts = pgTable(
  "lukas_action_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => actionIntents.id),
    actionId: integer("action_id")
      .notNull()
      .unique()
      .references(() => aktionenTable.id),
    ordinal: integer("ordinal").notNull().default(1),
    outcome: text("outcome").notNull().default("pending"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    proofRef: text("proof_ref"),
    signedReceipt: jsonb("signed_receipt"),
    lookups: integer("lookups").notNull().default(0),
    fence: uuid("fence"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [unique("lukas_attempt_ordinal").on(t.intentId, t.ordinal)],
);

export const actionRetries = pgTable("lukas_action_retries", {
  approvalId: integer("approval_id")
    .primaryKey()
    .references(() => approvals.id),
  intentId: uuid("intent_id")
    .notNull()
    .references(() => actionIntents.id),
  previousId: uuid("previous_id")
    .notNull()
    .references(() => actionAttempts.id),
});
