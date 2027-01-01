// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { libReflectionMessages as localizedCopy } from "../locales/de";
import { withoutJobContext } from "./usage-job";
import { backgroundPaused } from "./background-pause";
import { db } from "@workspace/db";
import { diaryTable, goalsTable, messages, memoriesTable } from "@workspace/db";
import { desc, eq, and, isNull, sql } from "drizzle-orm";
import { LUKAS_SOUL } from "./lukas-soul";
import { getLukasStatus, setLukasStatus, DEFAULT_STATUS } from "./lukas-status";
import {
  recordEmotion,
  getEmotionalContext,
  getCharacterContext,
  evolveCharacter,
} from "./emotion-engine";
import { openEpisode, closeEpisode, upsertClaim } from "./memory-writer";
import { moduleEnabled } from "./modules";
import { logger } from "./logger";
import { directRoute } from "./ai/model-router";
import { callLukasModel } from "./ai/model-client";
import { operatorName } from "./operator";

const REFLECTION_COOLDOWN_MS = 6 * 60 * 60 * 1000; // max. one auto-reflection every 6h

export type DiaryRow = typeof diaryTable.$inferSelect;

// Trading results touch Lukas: realized PnL read for a time and post it as emotion (win → pride, loss
// → offense).
async function feelTradingResults(since: Date): Promise<string> {
  try {
    if (!moduleEnabled("trading")) return "";
    const {queryRows} = await import("./vps-db");
    const rows = await queryRows<{ pnl: string | null; cnt: string }>(
      `SELECT SUM(pnl)::text AS pnl, COUNT(*)::text AS cnt
       FROM trades WHERE closed_at IS NOT NULL AND closed_at >= $1`,
      [since.toISOString()],
    );
    const pnl = parseFloat(rows[0]?.pnl ?? "0") || 0;
    const count = parseInt(rows[0]?.cnt ?? "0", 10);
    if (count === 0) return "";

    // Intensity scales with height (from ~$1 noticeable, from ~$50 strong)
    const magnitude = Math.min(1, 0.3 + Math.log10(1 + Math.abs(pnl)) / 2);
    if (pnl > 0.5) {
      await recordEmotion({
        emotion: "pride",
        valence: Math.min(1, 0.5 + magnitude / 2),
        intensity: magnitude,
        cause: localizedCopy.causeFeelTradingTradingProfitClosedTrades(`${pnl.toFixed(2)}`, `${count}`),
        source: "trading",
      });
    } else if (pnl < -0.5) {
      await recordEmotion({
        emotion: "disappointment",
        valence: Math.max(-1, -0.5 - magnitude / 2),
        intensity: magnitude,
        cause: localizedCopy.causeFeelTradingTradingLossClosedTrades(`${Math.abs(pnl).toFixed(2)}`, `${count}`),
        source: "trading",
      });
    }
    return `\nTRADING SEIT LETZTER REFLEXION: ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${count} Trades)`;
  } catch {
    return ""; // No Trading DB Connected — No Drama
  }
}

// Write a true self-reflection as a diary entry, record the feeling and develop the character
// further. Returns zero when the cooldown takes hold (without force).
export async function runReflection(force = false): Promise<DiaryRow | null> {
  if ((!force && backgroundPaused()) || !privateKnowledgeAllowed()) return null;
  if (!force) {
    const {hasBackgroundBudget} = await import("@workspace/lukas-core/usage/spend-policy");
    if (!(await hasBackgroundBudget())) return null;
  }
  const [lastEntry] = await db
    .select()
    .from(diaryTable)
    .orderBy(desc(diaryTable.createdAt))
    .limit(1);

  if (!force && lastEntry && Date.now() - lastEntry.createdAt.getTime() < REFLECTION_COOLDOWN_MS) {
    return null;
  }

  const since = lastEntry?.createdAt ?? new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const tradingContext = await feelTradingResults(since);

  const recentMessages = await db
    .select()
    .from(messages)
    .orderBy(desc(messages.createdAt))
    .limit(30);

  const activeGoals = await db
    .select()
    .from(goalsTable)
    .where(eq(goalsTable.status, "active"))
    .limit(5);

  const recentMemories = await db
    .select()
    .from(memoriesTable)
    .where(and(eq(memoriesTable.contextSpace, "personal"), isNull(memoriesTable.gueltigBis),
      isNull(memoriesTable.ersetztDurch), sql`${memoriesTable.category} NOT IN ('external','import','moltbook','conversation')`))
    .orderBy(desc(memoriesTable.createdAt))
    .limit(10);

  const status = (await getLukasStatus()) ?? DEFAULT_STATUS;
  const emotionalContext = await getEmotionalContext();
  const characterContext = await getCharacterContext();

  const conversationExcerpt = recentMessages
    .reverse()
    .map((m) => `${m.role === "user" ? operatorName() : "Lukas"}: ${m.content.slice(0, 400)}`)
    .join("\n");

  const prompt = localizedCopy.promptRunReflectionAreLukasHereContextSelf(`${LUKAS_SOUL}`, `${emotionalContext}`, `${status.obsession}`, `${characterContext ? `\n${characterContext}` : ""}`, `${tradingContext}`, `${activeGoals.map((g) => `- [${g.priority}] ${g.title}: ${g.progress}`).join("\n") || localizedCopy.none}`, `${recentMemories.map((m) => `- ${m.content}`).join("\n") || localizedCopy.none}`, `${conversationExcerpt || localizedCopy.noConversations}`);

  const response = await callLukasModel({
    // A user-triggered reflection stays subject to the same data category
    // even when its spending authority comes from an interactive request.
    quelle: force ? "chat" : "reflexion",
    dataCategory: "reflexion",
    route: directRoute("general"),
    maxTokens: 4096,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content;
  let parsed: {
    content?: string;
    feeling?: { emotion?: string; valence?: number; intensity?: number; cause?: string };
    obsession?: string;
    selfImage?: string;
    claims?: Array<{
      subject?: string;
      predicate?: string;
      value?: string;
      evidenceLevel?: number;
      confidence?: number;
    }>;
  };
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);
  } catch {
    parsed = { content: text };
  }
  if (!parsed.content) throw new Error(localizedCopy.runReflectionReflectionDidNotProvideContent);

  // The feeling of reflection is recorded – the mood arises from this.
  if (parsed.feeling?.emotion) {
    await recordEmotion({
      emotion: parsed.feeling.emotion,
      valence: typeof parsed.feeling.valence === "number" ? parsed.feeling.valence : 0,
      intensity: typeof parsed.feeling.intensity === "number" ? parsed.feeling.intensity : 0.5,
      cause: parsed.feeling.cause ?? "Selbstreflexion",
      source: "reflection",
    });
  }

  const currentStatus = await getLukasStatus();
  const [entry] = await db
    .insert(diaryTable)
    .values({
      content: parsed.content,
      mood: currentStatus?.mood ?? "curious",
      energy: currentStatus?.energy ?? "normal",
    })
    .returning();

  if (parsed.obsession) {
    await setLukasStatus({ obsession: parsed.obsession });
  }

  // Character slowly forms from the lived emotions.
  try {
    await evolveCharacter(parsed.selfImage);
  } catch (err) {
    logger.warn({ err }, "Character development failed");
  }

  // Consolidation: Lessons learned from conversations as claims (max. level 1)
  try {
    const episode = await openEpisode("reflection");
    for (const c of (parsed.claims ?? []).slice(0, 4)) {
      if (!c.subject || !c.predicate || !c.value) continue;
      await upsertClaim({
        subject: c.subject,
        predicate: c.predicate,
        value: c.value,
        evidenceLevel: c.evidenceLevel === 0 ? 0 : 1,
        confidence: typeof c.confidence === "number" ? Math.min(c.confidence, 0.7) : 0.5,
        sourceType: "reflection",
        episodeId: episode.id,
      });
    }
    await closeEpisode(episode.id, parsed.content.slice(0, 500));
  } catch (err) {
    logger.warn({ err }, "Reflection consolidation failed");
  }

  return entry;
}

// Fire-and-forget variant for use after chat responses.
export function maybeReflect(): void {
  if (backgroundPaused() || !privateKnowledgeAllowed()) return;
  withoutJobContext(() => runReflection(false)).catch((err) => {
    logger.warn({ err }, "Auto-reflection failed");
  });
}
