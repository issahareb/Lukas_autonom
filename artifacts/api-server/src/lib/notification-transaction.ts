// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";

export async function notificationTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
  source: Pick<typeof pool, "connect"> = pool,
): Promise<T> {
  const client = await source.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    if ((await client.query("COMMIT")).command !== "COMMIT") throw new Error("Unconfirmed notification transaction");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => { discard = true; });
    throw error;
  } finally {
    client.release(discard);
  }
}

/** The caller must lock and verify a linked report or an SMS alert first. */
export async function closeAutomaticNotice(client: PoolClient, id: number) {
  const closed = await client.query(
    `UPDATE lukas_meldungen SET status='erledigt', gelesen=true, antwort=NULL, erledigt_at=now()
     WHERE id=$1 AND status='offen' RETURNING id`,
    [id],
  );
  if (closed.rowCount !== 1) throw new Error("Unconfirmed notice acknowledgement");
}
