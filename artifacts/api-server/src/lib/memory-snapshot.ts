// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool, type Claim } from "@workspace/db";
import {
  cleanKnowledge,
  privateKnowledgeAllowed,
} from "@workspace/lukas-core/agent/knowledge-privacy";
import type { MemoryHit } from "./memory-retrieval";

type Table = "memory" | "claim" | "conversation" | "episode";
type Revision = { external?: boolean; table: Table; id: number; fields: unknown[] };
export function claimRevision(c: Claim): Revision {
  return {
    table: "claim",
    external: /^(external|moltbook|web|email|mcp|document|browser|url|github|reflection|import|tool|attachment)(?:$|[_:-])/i.test(c.sourceType),
    id: c.id,
    fields: [
      c.subject,
      c.predicate,
      c.value,
      c.status,
      c.sourceType,
      c.sourceId,
      c.evidenceLevel,
      c.confidence,
    ],
  };
}

/** Re-read just the selected evidence in one statement, after awaited model
 * or graph work. Keep supporting edges, not just the rendered claim's ID.
 * No document text, keys, or digests are written to telemetry. */
export class EvidenceWindow {
  readonly hits: MemoryHit[] = [];
  readonly #sources = new Map<MemoryHit, Revision[]>();
  add(hit: MemoryHit, ...sources: Revision[]) {
    if (!sources.length) return;
    this.#sources.set(hit, sources);
    this.hits.push(hit);
  }
  async current(candidates: MemoryHit[], limit: number): Promise<MemoryHit[]> {
    if (!privateKnowledgeAllowed() || !candidates.length) return [];
    const selected = candidates.slice(0, Math.max(12, limit * 2));
    const ids: Record<Table, Set<number>> = {
      memory: new Set(),
      claim: new Set(),
      conversation: new Set(),
      episode: new Set(),
    };
    for (const hit of selected)
      for (const source of this.#sources.get(hit) ?? [])
        ids[source.table].add(source.id);
    const { rows } = await pool.query<{
      kind: Table;
      id: number;
      fields: unknown[];
      untrusted: boolean;
    }>(
      `
      SELECT 'memory' AS kind,id,json_build_array(category,content,tags) AS fields,
        category IN ('conversation','external','moltbook','import') AS untrusted
      FROM lukas_memories WHERE id=ANY($1::int[]) AND gueltig_bis IS NULL AND ersetzt_durch IS NULL
      UNION ALL SELECT 'claim',id,json_build_array(subject,predicate,value,status,source_type,source_id,evidence_level,confidence),false
      FROM lukas_claims WHERE id=ANY($2::int[]) AND status IN ('verified','corroborated','unverified','contradicted')
      UNION ALL SELECT 'conversation',id,json_build_array(conversation_id,role,content),
        EXISTS(SELECT 1 FROM lukas_source_marks sm WHERE sm.scope='chat:'||lukas_messages.conversation_id::text)
      FROM lukas_messages WHERE id=ANY($3::int[]) AND role IN ('user','assistant')
      UNION ALL SELECT 'episode',id,json_build_array(kind,summary),true
      FROM lukas_episodes WHERE id=ANY($4::int[])`,
      [
        [...ids.memory],
        [...ids.claim],
        [...ids.conversation],
        [...ids.episode],
      ],
    );
    // Summaries and old chat copies lack complete lineage. Require the same
    // protections as a marked source without promoting them to verified facts.
    const untrusted = new Set(rows.filter(r => r.untrusted).map(r => r.kind + ":" + r.id));
    const current = new Map(
      rows.map((r) => [r.kind + ":" + r.id, JSON.stringify(r.fields)]),
    );
    if (!privateKnowledgeAllowed()) return [];
    return selected
      .filter((hit) =>
        this.#sources
          .get(hit)
          ?.every(
            (source) =>
              current.get(source.table + ":" + source.id) ===
              JSON.stringify(source.fields),
          ),
      )
      .slice(0, limit)
      .map((hit) => ({
        ...hit, text: cleanKnowledge(hit.text),
        ...(this.#sources.get(hit)?.some(source => source.external || untrusted.has(source.table + ":" + source.id)) ? { external: true } : {}),
      }));
  }
}
