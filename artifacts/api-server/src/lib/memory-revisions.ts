// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { db, memoriesTable as memories } from "@workspace/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  cleanKnowledge,
  privateKnowledgeAllowed,
} from "@workspace/lukas-core/agent/knowledge-privacy";

export const externalMemoryOrigins = new Set(["moltbook", "external", "import"]);
const allowed = new Set(["personal", "project", "preference", "fact", "idea"]);

/** A correction is conditional on the predecessor still being live. Both
 * versions take their effective boundaries from the same database clock. */
export async function publishMemory(
  input: Record<string, unknown>,
  external: boolean,
) {
  if (!privateKnowledgeAllowed())
    throw Error("Personal memory unavailable in this task.");
  const content = String(input.content ?? "").trim();
  if (!content || cleanKnowledge(content) !== content)
    throw Error("Memory not saved. Remove credentials before trying again.");
  const importance = Number(input.importance ?? 5);
  if (!Number.isInteger(importance) || importance < 1 || importance > 10)
    throw Error("Invalid memory priority.");
  const tags = Array.isArray(input.tags)
    ? input.tags.map(String).map(cleanKnowledge)
    : [];
  const category =
    typeof input.category === "string" && allowed.has(input.category)
      ? input.category
      : "personal";
  const previous =
    input.ersetzt === undefined ? undefined : Number(input.ersetzt);
  if (
    previous !== undefined &&
    (!Number.isSafeInteger(previous) || previous <= 0)
  )
    throw Error("Replacement requires an existing memory ID.");
  return db.transaction(async (tx) => {
    const [old] = previous
      ? await tx
          .select({ id: memories.id, category: memories.category })
          .from(memories)
          .where(
            and(
              eq(memories.id, previous),
              isNull(memories.gueltigBis),
              isNull(memories.ersetztDurch),
            ),
          )
          .for("update")
      : [];
    if (previous && !old)
      throw Error(
        "Memory changed or removed. Read its current version before editing.",
      );
    // A correction may arrive in a clean chat. Preserve the predecessor's
    // protection even when the new request proposes a trusted category.
    const inherited = old && (externalMemoryOrigins.has(old.category) || old.category === "conversation");
    const origin = old?.category === "moltbook"
      ? "moltbook"
      : external || inherited ? "external" : category;
    const [row] = await tx
      .insert(memories)
      .values({
        content,
        category: origin,
        ...contextIndex(content, origin, tags),
        importance,
        tags,
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: memories.id });
    if (old) {
      const updated = await tx
        .update(memories)
        .set({
          gueltigBis: sql`(SELECT created_at FROM lukas_memories WHERE id=${row.id})`,
          ersetztDurch: row.id,
        })
        .where(
          and(
            eq(memories.id, old.id),
            isNull(memories.gueltigBis),
            isNull(memories.ersetztDurch),
          ),
        )
        .returning({ id: memories.id });
      if (updated.length !== 1)
        throw Error("Memory revision lost its predecessor.");
    }
    return { id: row.id, replaced: old?.id };
  });
}
