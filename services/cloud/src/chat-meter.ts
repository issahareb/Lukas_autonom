// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import {inTransaction} from "./db";
import {finishLocked} from "./settlement";
import type {Ticket} from "./chat-recovery";

// Fence the reservation before the model client can send a request. A crash
// after this boundary is ambiguous even if the socket hasn't written yet.
export async function dispatchChatModel(pool:pg.Pool,t:Ticket,id:string){
  await inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    const lease=await db.query(`UPDATE active_chats SET budget_note=NULL
      WHERE account_id=$1 AND conversation_id=$2 AND holder=$3 AND NOT cancelled
      RETURNING question_id`,[t.account,t.conversation,t.holder]);
    if(!lease.rowCount)throw Error("Chat lease lost");
    const result=await db.query(`UPDATE charges SET chat_sent=true
      WHERE id=$1 AND account_id=$2 AND chat_holder=$3 AND held AND NOT chat_sent`,[id,t.account,t.holder]);
    if(!result.rowCount)throw Error("Model attempt no longer available");
  });
}

// Never infer death from wall time. Claiming a chat replaces its holder, and
// completion removes it. Recheck under the same lock as pool settlement.
export async function recoverChatHolds(pool:pg.Pool){
  const orphan=`held AND chat_holder IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM active_chats t WHERE t.holder=c.chat_holder AND t.account_id=c.account_id)`;
  if(!(await pool.query("SELECT 1 FROM charges c WHERE "+orphan+" LIMIT 1")).rowCount)return;
  await inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    const {rows}=await db.query(`SELECT id,chat_sent,paid FROM charges c WHERE ${orphan}
      ORDER BY id LIMIT 100 FOR UPDATE`);
    for(const row of rows){
      if(!row.chat_sent || !row.paid){
        await finishLocked(db,row.id,{real:0});
        continue;
      }
      // Preserve the full financial exposure in #316. No invented measured
      // usage and no duplicate debit to the user's quota during recovery.
      await db.query(`UPDATE charges SET held=false,estimated=true,
        interrupted_owner=account_id,interrupted_quota=quota_id,account_id=NULL,quota_id=NULL
        WHERE id=$1 AND held`,[row.id]);
    }
  });
}
