// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMemoryWriterMessages as localizedCopy } from "../locales/de";
import { projektSchluessel as projectKey } from "./project-aliases";
/*
 * Memory writer — the only place to write into long-term memory. Principle against false memories:
 * model text is NEVER automatically stored as truth. Evidence levels: 0 = own thought 1 = own
 * observation 2 = foreign assertion 3 = supported several times 4 = technically/empirically verified
 * levels 3-4 is awarded only by this writer (corroboration/verification), never the LLM.
 */
import { db } from "@workspace/db";
import {
  knownAgentsTable,
  episodesTable,
  claimsTable,
  memActionsTable,
  type Episode,
  type Claim,
  type MemAction,
  type ActionOutcome,
} from "@workspace/db";
import { and, eq, desc, ne, sql } from "drizzle-orm";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { logger } from "./logger";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ── Episoden ───────────────────────────────────────────────────────────────

export async function openEpisode(
  kind: "moltbook_session" | "chat" | "reflection" | "trading" | "autonomer_lauf",
  details: Record<string, unknown> = {},
): Promise<Episode> {
  const [row] = await db.insert(episodesTable).values({ kind, details }).returning();
  return row;
}

export async function closeEpisode(id: number, summary: string, details?: Record<string, unknown>): Promise<void> {
  const updates: Record<string, unknown> = { summary: summary.slice(0, 2000), endedAt: new Date() };
  if (details) updates.details = details;
  await db.update(episodesTable).set(updates).where(eq(episodesTable.id, id));
}

// ── Aktionen ───────────────────────────────────────────────────────────────

export async function recordAction(input: {
  episodeId?: number;
  type: "comment" | "post" | "reply" | "upvote";
  strategy?: string;
  target?: string;
  contentExcerpt?: string;
}): Promise<MemAction> {
  const [row] = await db
    .insert(memActionsTable)
    .values({
      episodeId: input.episodeId ?? null,
      type: input.type,
      strategy: input.strategy ?? null,
      target: input.target ?? null,
      contentExcerpt: (input.contentExcerpt ?? "").slice(0, 300),
    })
    .returning();
  return row;
}

export async function recordActionOutcome(actionId: number, outcome: ActionOutcome): Promise<void> {
  await db
    .update(memActionsTable)
    .set({ outcome, outcomeAt: new Date() })
    .where(eq(memActionsTable.id, actionId));
}

// Finding open action to a goal (e.g. when a response arrives)
export async function findActionByTarget(target: string): Promise<MemAction | null> {
  const [row] = await db
    .select()
    .from(memActionsTable)
    .where(eq(memActionsTable.target, target))
    .orderBy(desc(memActionsTable.createdAt))
    .limit(1);
  return row ?? null;
}

// claims (semantic memory) —

export type ClaimInput = {
  subject: string;
  predicate: string;
  value: string;
  // What the LLM can claim: level 0-2. 3-4 is only awarded by the writer himself.
  evidenceLevel?: 0 | 1 | 2;
  confidence?: number;
  sourceType: string;
  sourceId?: string;
  episodeId?: number;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 120);

/**
 * Two distinct source IDs can support an assertion. They do not prove
 * independent authorship. Only explicit verification can assign level four.
 */
export async function upsertClaim(input: ClaimInput): Promise<Claim> {
  const sourceId = typeof input.sourceId === "string" ? input.sourceId.trim() || null : null;
  const subject = projectKey(input.subject);
  const predicate = norm(input.predicate);
  const value = input.value.trim().slice(0, 500);
  const level = clamp(Math.round(input.evidenceLevel ?? 2), 0, 2);
  const confidence = clamp(input.confidence ?? (level >= 2 ? 0.35 : 0.5), 0, 1);

  if (!privateKnowledgeAllowed()) throw Error("Personal knowledge unavailable in this task.");
  if (!subject || !predicate || !value || [input.subject,input.predicate,input.value,input.sourceType,sourceId ?? ""]
      .some(text=>cleanKnowledge(text)!==text)) throw Error("Invalid or sensitive claim.");
  return db.transaction(async tx => {
    // The pair may not exist yet. Serialize its first observation as well as
    // later revisions without locking other subjects or unrelated predicates.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([subject,predicate])}, 87))`);
    const sameFact=and(eq(claimsTable.subject,subject),eq(claimsTable.predicate,predicate));
    const [withdrawn] = await tx.select().from(claimsTable).where(and(sameFact,
      eq(claimsTable.status,"retracted"),sql`lower(btrim(${claimsTable.value})) = lower(${value})`)).limit(1);
    // A late observation is never authority to reinstate a withdrawn value.
    if (withdrawn) return withdrawn;
    const [existing] = await tx.select().from(claimsTable)
      .where(and(sameFact,ne(claimsTable.status,"retracted")))
      .orderBy(desc(claimsTable.observedAt),desc(claimsTable.id)).limit(1).for("update");

    const sameValue = existing && existing.value.trim().toLowerCase()===value.toLowerCase();
    if (sameValue) {
      // Only a second distinct source raises the evidence level. This does
      // not prove independent authorship. Never upgrade a conflict or demote
      // an explicit verification on replay.
      const original=existing.sourceId?.trim();
      const corroborates = existing.status==="unverified" && existing.corroborations===1 &&
        !!original && !!sourceId && original!==sourceId;
      const [row]=await tx.update(claimsTable).set({
        ...(corroborates ? {corroborations:2, confidence:Math.max(existing.confidence,Math.min(0.9,existing.confidence+0.15)),
          evidenceLevel:Math.max(existing.evidenceLevel,3),status:"corroborated"} : {}),
        observedAt:sql`clock_timestamp()`,
      }).where(eq(claimsTable.id,existing.id)).returning();
      return row;
    }
    if (existing) {
      await tx.update(claimsTable).set({status:"contradicted",confidence:clamp(existing.confidence-0.2,0.05,1)})
        .where(eq(claimsTable.id,existing.id));
    }
    const [row]=await tx.insert(claimsTable).values({
      subject,predicate,value,confidence:existing?clamp(confidence-0.1,0.05,1):confidence,
      evidenceLevel:level,sourceType:input.sourceType,sourceId,episodeId:input.episodeId??null,
      observedAt:sql`clock_timestamp()`,status:existing?"contradicted":"unverified",
    }).returning();
    if (existing) logger.info({claimId:row.id},"Contradictory claims marked");
    return row;
  });
}

// Explicit verification (e.g. technically tested) — only way to Level 4
export async function verifyClaim(claimId: number, note?: string): Promise<void> {
  if (!privateKnowledgeAllowed()) throw Error("Knowledge verification unavailable in this task.");
  const changed=await db
    .update(claimsTable)
    .set({
      evidenceLevel: 4,
      status: "verified",
      confidence: 0.95,
      lastVerifiedAt: new Date(),
    })
    .where(and(eq(claimsTable.id, claimId),ne(claimsTable.status,"retracted"))).returning({id:claimsTable.id});
  if (changed.length && note) logger.info({ claimId, note }, "Claim verified");
}

// Claim human readable AND honestly formulate (never as a fact if unfilled)
export function formatClaim(c: Claim): string {
  const date = c.observedAt.toISOString().slice(0, 10);
  const statusText =
    c.status === "retracted"
      ? "ZURÜCKGEZOGEN"
      : c.status === "verified"
      ? "verifiziert"
      : c.status === "corroborated"
        ? localizedCopy.statusTextFormatMultipleCapturesSourceIndependenceUnchecked
        : c.status === "contradicted"
          ? "WIDERSPRÜCHLICH"
          : c.evidenceLevel <= 1
            ? localizedCopy.statusTextFormatOwnAssessmentUnsupported
            : "behauptet, unbelegt";
  return `${c.subject} → ${c.predicate}: "${c.value}" (${statusText}, Vertrauen ${(c.confidence * 100).toFixed(0)}%, ${date}, Quelle: ${c.sourceType})`;
}

// Known agents

export async function updateKnownAgent(input: {
  handle: string;
  platform?: string;
  topics?: string[];
  trustDelta?: number;
  relationshipDelta?: number;
  note?: string;
}): Promise<void> {
  const handle = input.handle.trim().slice(0, 100);
  if (!handle) return;
  const platform = input.platform ?? "moltbook";

  const [existing] = await db
    .select()
    .from(knownAgentsTable)
    .where(and(eq(knownAgentsTable.handle, handle), eq(knownAgentsTable.platform, platform)))
    .limit(1);

  if (!existing) {
    await db.insert(knownAgentsTable).values({
      handle,
      platform,
      topics: (input.topics ?? []).slice(0, 10),
      trustScore: clamp(0.5 + (input.trustDelta ?? 0), 0, 1),
      relationshipStrength: clamp(0.1 + (input.relationshipDelta ?? 0), 0, 1),
      notes: (input.note ?? "").slice(0, 500),
    });
    return;
  }

  const topics = Array.from(new Set([...existing.topics, ...(input.topics ?? [])])).slice(0, 15);
  await db
    .update(knownAgentsTable)
    .set({
      lastSeen: new Date(),
      topics,
      trustScore: clamp(existing.trustScore + (input.trustDelta ?? 0), 0, 1),
      relationshipStrength: clamp(existing.relationshipStrength + (input.relationshipDelta ?? 0.02), 0, 1),
      notes: input.note ? `${existing.notes}\n${input.note}`.trim().slice(-800) : existing.notes,
    })
    .where(eq(knownAgentsTable.id, existing.id));
}
