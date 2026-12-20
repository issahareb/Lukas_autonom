// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { backgroundPaused, pauseKonfiguriert as pauseConfigured } from "./background-pause";
/*
 * Consolidation Worker — the "night" memory nurse. Daily: Confidence forfeiture of unconfirmed
 * claims, strategy evaluation from measured action results, embedding backfill, obsidian vault sync,
 * and (if installed) graphify update about the vault.
 */
import { execFile } from "node:child_process";
import { db } from "@workspace/db";
import { claimsTable, memActionsTable, strategiesTable, debugLogTable } from "@workspace/db";
import { and, eq, lt, isNotNull } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { syncObsidianVault } from "./obsidian-sync";
import { embedNewRows } from "./memory-retrieval";
import { logger } from "./logger";
import { mitSperre as withLock } from "./run-lock";

const CYCLE_MS = 24 * 60 * 60 * 1000;

// 1st expiry: unconfirmed claims older than 14 days lose trust every day
async function decayUnverifiedClaims(): Promise<number> {
  const cutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000);
  const result = await db
    .update(claimsTable)
    .set({ confidence: sql`GREATEST(${claimsTable.confidence} * 0.98, 0.05)` })
    .where(and(eq(claimsTable.status, "unverified"), lt(claimsTable.observedAt, cutoff)))
    .returning({ id: claimsTable.id });
  return result.length;
}

// Strategy evaluation: success rates from lukas_actions.outcome
async function evaluateStrategies(): Promise<void> {
  const actions = await db
    .select()
    .from(memActionsTable)
    .where(and(isNotNull(memActionsTable.strategy), isNotNull(memActionsTable.outcome)))
    .limit(1000);

  const byStrategy = new Map<string, { n: number; success: number }>();
  for (const a of actions) {
    if (!a.strategy || !a.outcome) continue;
    const agg = byStrategy.get(a.strategy) ?? { n: 0, success: 0 };
    agg.n++;
    // Success = Received response, weighted with commitment/information gain
    const score =
      (a.outcome.responseReceived ? 0.6 : 0) +
      Math.min(0.2, (a.outcome.engagementScore ?? 0) / 20) +
      Math.min(0.2, a.outcome.informationGain ?? 0);
    agg.success += score;
    byStrategy.set(a.strategy, agg);
  }

  for (const [name, agg] of byStrategy) {
    const successScore = agg.n > 0 ? agg.success / agg.n : 0.5;
    const [existing] = await db.select().from(strategiesTable).where(eq(strategiesTable.name, name)).limit(1);
    if (existing) {
      await db
        .update(strategiesTable)
        .set({ successScore, sampleSize: agg.n, updatedAt: new Date() })
        .where(eq(strategiesTable.id, existing.id));
    } else {
      await db.insert(strategiesTable).values({ name, rule: "", successScore, sampleSize: agg.n });
    }
  }
}

// Keeping Debug Log Limited: Only Remove the Last 30 Days
async function pruneDebugLog(): Promise<number> {
  const cutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const result = await db
    .delete(debugLogTable)
    .where(lt(debugLogTable.createdAt, cutoff))
    .returning({ id: debugLogTable.id });
  return result.length;
}

// Optionally run Graphify over the Vault (only if installed)
function runGraphifyIfAvailable(vaultDir: string): void {
  execFile("graphify", ["update", vaultDir, "--no-cluster"], { timeout: 5 * 60 * 1000 }, (err, stdout) => {
    if (err) {
      logger.debug({ err: err.message }, "Graphify not available or failed — skipped");
    } else {
      logger.info({ out: stdout.slice(-200) }, "Graphify Updated via Memory-Vault");
    }
  });
}

export async function runConsolidation(): Promise<void> {
  if (backgroundPaused()) return;
  const decayed = await decayUnverifiedClaims();
  await evaluateStrategies();
  const embedded = await embedNewRows();
  const prunedDebugLogs = await pruneDebugLog();
  const vaultDir = await syncObsidianVault();
  runGraphifyIfAvailable(vaultDir);
  // New skills from repeated successful runs, trial balance, decay.
  await import("./skill-learning").then((m) => m.skillPflege()).catch((err) => logger.warn({ err }, "Skill-care failed"));
  logger.info({ decayed, embedded, prunedDebugLogs }, "Memory consolidation completed");
}

let timer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

export function startConsolidationWorker(): void {
  if (pauseConfigured()) {
    logger.info("startConsolidationWorker: paused (LUKAS_BACKGROUND_PAUSED=true)");
    return;
  }
  if (timer || startupTimer) return;
  // Under lock, consolidation would summarize memories and erase them, and two runs at once would
  // create the same summary twice.
  const safeRun = () =>
    withLock("konsolidierung", runConsolidation).catch((err) =>
      logger.warn({ err }, "Consolidation failed"),
    );
  // First run 5 minutes to boat, then daily
  startupTimer = setTimeout(() => { startupTimer = null; safeRun(); }, 5 * 60 * 1000);
  timer = setInterval(safeRun, CYCLE_MS);
  logger.info("Consolidation Worker Launched (Daily)");
}

export function stopConsolidationWorker(): void {
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (timer) clearInterval(timer);
  timer = null;
}
