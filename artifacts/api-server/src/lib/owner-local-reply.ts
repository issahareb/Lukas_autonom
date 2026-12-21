// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { notificationTransaction as transaction } from "./notification-transaction";

/** One owner-only local read. Leave interrupted work, notices and approvals
 * untouched. The message pair is visible only after a confirmed commit. */
export async function saveLocalReply(
  conversationId: number,
  content: string,
  read: (client: PoolClient) => Promise<string>,
) {
  return transaction(async (client) => {
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok", [
      "lukas-work:conversation:" + conversationId,
    ]);
    if (lock.rows[0]?.ok !== true) return null;
    const answer = await read(client);
    const save = async (role: string, text: string) => {
      const result = await client.query(
        `INSERT INTO lukas_messages(conversation_id,role,content,created_at)
        VALUES ($1,$2,$3,clock_timestamp()) RETURNING id`,
        [conversationId, role, text],
      );
      const id = result.rows[0]?.id;
      if (!Number.isSafeInteger(id) || id < 1) throw Error("Chat row missing");
      return id as number;
    };
    const user = await save("user", content);
    const assistant = await save("assistant", answer);
    const check = await client.query(
      `SELECT id FROM lukas_messages WHERE conversation_id=$1
      AND ((id=$2 AND role='user' AND content=$3) OR (id=$4 AND role='assistant' AND content=$5))
      ORDER BY created_at,id`,
      [conversationId, user, content, assistant, answer],
    );
    if (check.rowCount !== 2 || check.rows[0].id !== user || check.rows[1].id !== assistant)
      throw Error("Unconfirmed chat reply");
    return { user, answer };
  });
}
