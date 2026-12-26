// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

/** Return candidate IDs only. Retrieval rechecks the original embedding,
 * identity, validity and evidence before admitting any result to a prompt.
 * No DDL or extension installation takes place on a user request. */
export async function semanticCandidates(query: number[]): Promise<number[]> {
  const norm = Math.sqrt(query.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || !norm) return [];
  const normalized = query.map(v => v / norm);
  return db.transaction(async tx => {
    // Limit this optional scan, respecting a stricter operator timeout. A
    // cancelled statement rolls back here, outside other memory lookups.
    await tx.execute(sql`
      SELECT set_config('statement_timeout', least(nullif(setting::int,0),2000)::text,true)
      FROM pg_settings WHERE name = 'statement_timeout'`);
    const native = await tx.execute(sql`
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'lukas_memories'::regclass
        AND attname = 'retrieval_vector' AND attgenerated = 's'
        AND atttypid = to_regtype('public.vector') AND NOT attisdropped`);
    const result = native.rows.length
      ? await tx.execute<{id:number}>(sql`
          SELECT id FROM (
            SELECT id, CASE WHEN public.vector_dims(retrieval_vector) = ${query.length}
              THEN retrieval_vector OPERATOR(public.<=>) ${JSON.stringify(normalized)}::public.vector
            END AS distance
            FROM lukas_memories WHERE gueltig_bis IS NULL AND retrieval_vector IS NOT NULL
          ) candidates
          WHERE distance <= 0.28001
          ORDER BY distance, id DESC LIMIT 40`)
      : await tx.execute<{id:number}>(sql`
          SELECT m.id FROM lukas_memories m
          CROSS JOIN LATERAL jsonb_to_record(jsonb_build_object('vec',
            CASE WHEN jsonb_typeof(m.embedding) = 'array' THEN
              CASE WHEN jsonb_array_length(m.embedding) = ${query.length}
                AND NOT (m.embedding @? '$[*] ? (@.type() != "number")')
                THEN m.embedding END
            END)) AS k(vec float8[])
          CROSS JOIN LATERAL (
            SELECT sum(v*w) / nullif(sqrt(sum(v*v)),0) AS similarity
            FROM unnest(k.vec, ${sql.param(normalized)}::float8[]) AS components(v,w)
          ) ranked
          WHERE m.gueltig_bis IS NULL AND jsonb_typeof(m.embedding) = 'array'
            AND ranked.similarity >= 0.72
          ORDER BY ranked.similarity DESC, m.id DESC LIMIT 40`);
    return result.rows.map(row => row.id);
  });
}
