// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";

/** Exact search across live JSONB embeddings. Keep candidate selection inside
 * Postgres, including on installations without a vector extension. The scan
 * costs O(rows × dimensions), but only the best IDs cross the wire.
 */
export async function semanticCandidates(query: number[]): Promise<number[]> {
  const norm = Math.sqrt(query.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || !norm) return [];
  const { rows } = await pool.query<{ id: number }>(
    `SELECT m.id FROM lukas_memories m
     CROSS JOIN LATERAL (
       SELECT sum(v * ($1::float8[])[i]) / nullif(sqrt(sum(v * v)),0) AS similarity
       FROM (
         SELECT ord::int AS i,
                CASE WHEN jsonb_typeof(item)='number' THEN item::float8 END AS v
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.embedding)='array'
              THEN m.embedding ELSE '[]'::jsonb END) WITH ORDINALITY AS e(item,ord)
       ) components
       HAVING count(v) = $2
     ) ranked
     WHERE m.gueltig_bis IS NULL AND m.embedding IS NOT NULL
       AND CASE WHEN jsonb_typeof(m.embedding)='array' THEN jsonb_array_length(m.embedding) END = $2
       AND ranked.similarity >= 0.72
     ORDER BY ranked.similarity DESC, m.id DESC LIMIT 40`,
    [query.map(v => v / norm),query.length],
  );
  return rows.map(row => row.id);
}
