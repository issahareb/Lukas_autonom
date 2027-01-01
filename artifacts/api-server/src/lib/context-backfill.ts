// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db, memoriesTable as memories } from "@workspace/db";
import { isNull, sql } from "drizzle-orm";
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { logger } from "./logger";

// Short transactions, no model calls. The row itself is the checkpoint. A waiting
// delete or correction wins and there is no second copy to restore or reconcile.
export async function indexContextBatch() {
  if (!privateKnowledgeAllowed()) return 0;
  return db.transaction(async tx => {
    const rows = await tx.select({ id: memories.id, content: memories.content,
      category: memories.category, tags: memories.tags }).from(memories)
      .where(isNull(memories.contextSpace)).orderBy(memories.id).limit(128)
      .for("update", { skipLocked: true });
    if (!rows.length) return 0;
    const batch = rows.map(row => {
      const { contextSpace, goalRefs } = contextIndex(row.content, row.category, row.tags);
      return { id: row.id, space: contextSpace, goals: goalRefs };
    });
    await tx.execute(sql`UPDATE lukas_memories m SET context_space=p.space, goal_refs=p.goals
      FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) p(id integer, space text, goals integer[])
      WHERE m.id=p.id AND m.context_space IS NULL`);
    return batch.length;
  });
}

export function startContextIndex() {
  const tick = async () => {
    const count = await indexContextBatch().catch(() => {
      logger.warn("Context indexing deferred");
      return 0;
    });
    // Resume after locked records, rolling upgrades, or a temporarily unavailable database.
    setTimeout(tick, count ? 250 : 60_000).unref();
  };
  setTimeout(tick, 1000).unref();
}
