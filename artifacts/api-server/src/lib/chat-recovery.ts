// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import {randomUUID} from "node:crypto";
import {pool} from "@workspace/db";
import {loadEmergencyStop} from "./emergency-stop";
import {autoStartBlocked} from "./emergency-stop-state";
import {runningTurns} from "./chat-work-state";

export type PersonalClaim={conversation_id:number;question_id:number;turn_key:string;holder:string;
  options:{sprache?:string;attachmentIds:number[];modell:string;denktiefe:string;restricted:boolean};content:string;cancelled:boolean};
export const privateRecovery=()=>!!process.env.DATABASE_URL && process.env.LUKAS_ISOLATED_WORKSPACE!=="workspace" && process.env.LUKAS_WORK_PROGRESS!=="false";
export async function seenChat(conversation:number,key:string){
  return !!(await pool.query("SELECT 1 FROM lukas_chat_request_ids WHERE conversation_id=$1 AND turn_key=$2",
    [conversation,key.toLowerCase()])).rowCount;
}
export class PersonalBudgetPause extends Error {}

export async function deferChat(conversation:number,holder:string,en:boolean){
  const note=en ? "Budget unavailable. Work will resume when the budget is available."
    : "Kontingent nicht verfügbar. Lukas macht automatisch weiter, sobald wieder Kontingent verfügbar ist.";
  const r=await pool.query(`UPDATE lukas_active_chats SET budget_note=$3,
    due=CASE WHEN cancelled THEN now() ELSE now()+interval '30 seconds' END
    WHERE conversation_id=$1 AND holder=$2 RETURNING cancelled`,[conversation,holder,note]);
  return r.rows[0]?.cancelled===false ? note : undefined;
}
export async function assertChatSlot(conversation:number,holder?:string,key?:string){
  // Recheck under the conversation advisory lock, before replacing the work journal.
  if(!holder && key && await seenChat(conversation,key))throw Error("Message already received");
  const row=(await pool.query("SELECT holder,cancelled FROM lukas_active_chats WHERE conversation_id=$1",[conversation])).rows[0];
  if(holder ? !row || row.holder!==holder || row.cancelled : !!row)throw Error("Conversation already active or stopped");
}
export async function cancelChat(conversation:number,key?:string){
  if(privateRecovery())await pool.query("UPDATE lukas_active_chats SET cancelled=true,due=least(due,now()) WHERE conversation_id=$1 AND ($2::text IS NULL OR turn_key=$2)",[conversation,key??null]);
}
export async function pulseChat(conversation:number,holder:string){
  const r=await pool.query("UPDATE lukas_active_chats SET due=now()+interval '35 seconds' WHERE conversation_id=$1 AND holder=$2 AND NOT cancelled",[conversation,holder]);
  if(!r.rowCount)throw Error("Conversation closed");
}
export async function closeChat(conversation:number,holder:string,notice?:string){
  await pool.query(`WITH closed AS (DELETE FROM lukas_active_chats WHERE conversation_id=$1 AND holder=$2 RETURNING conversation_id)
    INSERT INTO lukas_messages(conversation_id,role,content)
    SELECT conversation_id,'assistant',$3 FROM closed WHERE $3::text IS NOT NULL`,[conversation,holder,notice??null]);
}
export async function recoverChat(run:(row:PersonalClaim)=>Promise<void>){
  if(!privateRecovery() || autoStartBlocked())return;
  const {rows:[row]}=await pool.query<PersonalClaim>(`WITH picked AS (SELECT conversation_id FROM lukas_active_chats
    WHERE due<now() ORDER BY due FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE lukas_active_chats r SET holder=$1,due=now()+interval '35 seconds'
    FROM picked p,lukas_messages m WHERE r.conversation_id=p.conversation_id AND m.id=r.question_id
      AND m.conversation_id=r.conversation_id AND m.role='user' RETURNING r.*,m.content`,[randomUUID()]);
  if(!row)return;
  const id=row.conversation_id;
  if(runningTurns.has(id))return;
  if((await loadEmergencyStop()).aktiv || autoStartBlocked())return;
  const en=row.options.sprache==="en";
  const pause=en?"Paused after a restart. Check the last action or renew access.":"Nach dem Neustart pausiert. Bitte prüfe die letzte Aktion oder erneuere den Zugang.";
  if(row.cancelled || row.options.restricted)
    return closeChat(id,row.holder,row.cancelled?(en?"Stopped.":"Gestoppt."):pause);
  const pulse=setInterval(()=>void pulseChat(id,row.holder).catch(()=>{}),8000);
  try{
    try {
      await run(row);
    } catch(error) {
      if(!(error instanceof PersonalBudgetPause))throw error;
      clearInterval(pulse);
      await deferChat(id,row.holder,en);
      return;
    }
    // Early validation failures must be visible and cannot become a retry loop.
    await closeChat(id,row.holder,pause);
  }finally{clearInterval(pulse);}
}
