// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Pool } from "pg";
import { inTransaction } from "../db";

// No model or computer. Keep the newest exact match, scope every pass to
// one consenting account, and move duplicates atomically with an undo window.
export async function maintainWorkspace(pool: Pool) {
  await pool.query("DELETE FROM desk_links WHERE expires<=now()");
  await pool.query("DELETE FROM desk_archive WHERE archived<now()-interval '30 days'");
  const candidates = await pool.query(`SELECT d.person FROM desk_options d JOIN accounts a ON a.id=d.person
    WHERE d.upkeep AND a.stopped_at IS NULL AND (d.serviced IS NULL OR d.serviced<now()-interval '1 hour')
    ORDER BY d.serviced NULLS FIRST LIMIT 25`);
  for (const { person } of candidates.rows) await inTransaction(pool, async db => {
    const active = await db.query("SELECT FROM accounts WHERE id=$1 AND stopped_at IS NULL FOR NO KEY UPDATE SKIP LOCKED", [person]);
    if (!active.rowCount) return;
    const claim = await db.query(`UPDATE desk_options SET serviced=now() WHERE person=$1 AND upkeep
      AND (serviced IS NULL OR serviced<now()-interval '1 hour') RETURNING person`, [person]);
    if (!claim.rowCount) return;
    await db.query(`WITH ranked AS (
        SELECT id, row_number() OVER (PARTITION BY text COLLATE "C" ORDER BY id DESC) AS position
        FROM facts WHERE account_id=$1
      ), moved AS (
        DELETE FROM facts WHERE account_id=$1 AND id IN (
          SELECT id FROM ranked WHERE position>1 ORDER BY id LIMIT 25
        ) RETURNING text
      ) INSERT INTO desk_archive(id,person,text) SELECT gen_random_uuid(),$1,text FROM moved`, [person]);
  });
}
