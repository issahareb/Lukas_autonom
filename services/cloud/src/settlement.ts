// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import type { Charge } from "./plans";
import { safeAmount } from "./pool-policy";

export type Completion = {real:number} | {items:Charge[]};
const integer=(n:number)=>{
  if(n<0) throw Error("Invalid metered amount");
  return safeAmount(Math.ceil(n));
};

// Only accounting metadata. The ordered line number identifies attempts
// within a single reservation. Keep a tombstone even for a confirmed zero.
export function normalized(result:Completion) {
  if ("real" in result) return {real:integer(result.real)};
  return {items:result.items.map(i=>({
    model:i.model,micros:integer(i.micros),pot:i.pot,paid:i.paid,
    input:safeAmount(i.input),cached:safeAmount(i.cached),output:safeAmount(i.output),
    videoId:i.videoId??null,background:!!i.background,estimated:!!i.estimated,
  }))};
}

export async function finishLocked(db:Db,id:string,result:Completion,computer?:string) {
  const clean=normalized(result);
  const digest=createHash("sha256").update(JSON.stringify(clean)).digest("hex");
  await db.query("SELECT pg_advisory_xact_lock(726513912)");
  const receipt=(await db.query<{digest:string}>(
    "SELECT digest FROM pool_receipts WHERE reservation=$1 FOR UPDATE",[id])).rows[0];
  if(receipt){
    if(receipt.digest===digest) return "replay";
    await db.query("UPDATE pool_receipts SET conflict=true WHERE reservation=$1",[id]);
    return "conflict";
  }
  const {rows:[h]}=await db.query<{held:boolean;account_id:string|null;plan:string;pot:string;quota_id:string|null;
    model:string;paid:boolean;operator_computer:boolean;micros:string;service_time:string}>(`
    SELECT held,account_id,plan,pot,quota_id,model,paid,operator_computer,micros,at::text service_time
    FROM charges WHERE id=$1 AND (held OR
      (chat_holder IS NOT NULL AND chat_sent AND estimated AND reservation IS NULL)) FOR UPDATE`,[id]);
  if(!h || (computer && (h.account_id!==computer || h.model!=="computer"))) throw Error("Missing matching reservation");
  // Only interrupted chats need the extra write. Reattach under the same
  // transaction as the unique receipt, including late zero-cost responses.
  if(!h.held){
    const original=await db.query(`UPDATE charges SET account_id=interrupted_owner,quota_id=interrupted_quota,
      interrupted_owner=NULL,interrupted_quota=NULL,held=true,estimated=false,chat_holder=NULL
      WHERE id=$1 RETURNING account_id,quota_id`,[id]);
    h.account_id=original.rows[0].account_id;
    h.quota_id=original.rows[0].quota_id;
  }
  const actual=clean.real ?? safeAmount(clean.items!.reduce((sum,i)=>sum+(i.paid?i.micros:0),0));
  await db.query(`INSERT INTO pool_receipts(reservation,digest,service_at,reserved,actual)
    VALUES($1,$2,$3,$4,$5)`,[id,digest,h.service_time,h.micros,actual]);
  if(clean.real!==undefined && clean.real>0){
    await db.query(`UPDATE charges SET micros=$2,held=false,chat_holder=NULL,settled_at=clock_timestamp(),
      reservation=$1,position=0 WHERE id=$1 AND held`,[id,clean.real]);
  }else{
    await db.query("SELECT set_config('cloud.replacing_hold',$1,true)",[id]);
    await db.query("DELETE FROM charges WHERE id=$1 AND held",[id]);
    for(const [index,item] of (clean.items??[]).entries()){
      // Ownership and quota are read under lock, including transfers/deletions.
      await db.query(`INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,
        background,pot,quota_id,video_id,estimated,at,settled_at,reservation,position,operator_computer)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,clock_timestamp(),$15,$16,$17)`,
        [h.account_id,h.plan,item.model,item.micros,item.paid,item.input,item.cached,item.output,
         item.background,h.pot==="reserve"?h.pot:item.pot,h.quota_id,item.videoId,item.estimated,h.service_time,id,index,h.operator_computer]);
    }
    await db.query("SELECT set_config('cloud.replacing_hold','',true)");
    if(!h.operator_computer && (h.paid || actual)) await db.query("SELECT pool_delta($1,$2,$3)",[id,h.account_id,actual-(h.paid?Number(h.micros):0)]);
  }
  return "applied";
}

// Also usable by reconciliation after a process restart. No network calls.
export async function finish(pool:pg.Pool,id:string,result:Completion) {
  const state=await inTransaction(pool,db=>finishLocked(db,id,result));
  if(state==="conflict") throw Error("Conflicting settlement requires reconciliation");
}
