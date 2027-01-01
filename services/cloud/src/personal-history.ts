// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";

// Keep the normal chat endpoints bounded. Use keyset pages for the older archive.
// Never expose raw source records, keys or approval data through this route.
export async function hasPersonalHistory(pool: pg.Pool, account: string) {
  const { rows: [schema] } = await pool.query<{ ready: boolean }>(
    "SELECT to_regclass('cloud.personal_moves') IS NOT NULL AS ready");
  if (!schema?.ready) return false;
  return !!(await pool.query("SELECT 1 FROM cloud.personal_moves WHERE account_id=$1 AND after_mac IS NOT NULL", [account])).rowCount;
}

export async function historyPage(pool: pg.Pool, account: string, section: string, before: number, room?: number) {
  const args = [account, before];
  if (section === "chats") return (await pool.query(
    `SELECT c.id,c.title,c.created_at AS detail,c.id AS room FROM cloud.conversations c
     WHERE c.account_id=$1 AND c.lock_hash IS NULL AND c.id<$2::bigint ORDER BY c.id DESC LIMIT 40`, args)).rows;
  if (section === "messages" && room) return (await pool.query(
    `SELECT m.id,m.role AS title,m.content AS detail,m.created_at AS date FROM cloud.messages m
     JOIN cloud.conversations c ON c.id=m.conversation_id WHERE c.account_id=$1 AND c.lock_hash IS NULL
       AND m.id<$2::bigint AND c.id=$3 ORDER BY m.id DESC LIMIT 40`, [...args,room])).rows;
  if (section === "files") return (await pool.query(
    `SELECT f.id,f.filename AS title,c.title AS detail,f.id AS file,f.created_at AS date FROM cloud.files f
     JOIN cloud.conversations c ON c.id=f.conversation_id WHERE c.account_id=$1 AND c.lock_hash IS NULL
       AND f.id<$2::bigint AND f.message_id IS NOT NULL ORDER BY f.id DESC LIMIT 40`,args)).rows;
  if (section === "learning") return (await pool.query(
    `SELECT i.ordinal::text AS id,i.kind AS title,
       CASE i.kind WHEN 'skills' THEN concat_ws(' · ',i.detail->>'name','v'||(i.detail->>'version'),i.detail->>'status')
         WHEN 'strategies' THEN concat_ws(E'\\n',i.detail->>'name',i.detail->>'rule')
         WHEN 'episodes' THEN i.detail->>'summary'
         WHEN 'erfahrungen' THEN concat_ws(E'\\n',i.detail->>'werkzeug',i.detail->>'kontext',i.detail->>'grund')
         WHEN 'ziel_berichte' THEN concat_ws(E'\\n',i.detail->>'text',i.detail->>'erreicht')
         WHEN 'claims' THEN concat_ws(' ',i.detail->>'subject',i.detail->>'predicate',i.detail->>'value',i.detail->>'status')
       END AS detail,
       i.detail->>'nutzungen' AS uses,i.detail->>'erfolge' AS successes,i.detail->>'fehlschlaege' AS failures,
       i.detail->>'success_score' AS score,i.detail->>'sample_size' AS samples
     FROM cloud.personal_move_items i WHERE i.account_id=$1 AND i.ordinal<$2::bigint
       AND i.kind IN ('skills','strategies','episodes','erfahrungen','ziel_berichte','claims')
       AND (i.room IS NULL OR EXISTS (SELECT FROM cloud.conversations c
          WHERE c.id=i.room AND c.account_id=$1 AND c.lock_hash IS NULL))
     ORDER BY i.ordinal DESC LIMIT 40`,args)).rows.map(row => ({...row,id:Number(row.id)}));
  return undefined;
}
