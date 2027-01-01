// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type pg from "pg";
import { inTransaction } from "./db";
import { safeAmount } from "./pool-policy";

// Internal reconciliation adapter. No public route, credentials or invoice fetch.
// Supply only a stable opaque event reference, never a customer name or invoice.
export type Adjustment =
  | {charge:string; previous:number; actual:number}
  | {category:"infrastructure"|"provider-fee"; serviceAt:Date; actual:number};

export async function reconcile(pool:pg.Pool,event:string,item:Adjustment,
  release?:{month:string;micros:number}) {
  if(release) safeAmount(release.micros);
  if(!event.trim()) throw Error("Missing billing reference");
  safeAmount(item.actual);
  const external="category" in item;
  if(!external) safeAmount(item.previous);
  const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
  const key=hash(event),digest=hash(JSON.stringify(external
    ? [item.category,item.serviceAt.toISOString(),item.actual,release?.month,release?.micros]
    : [item.charge,item.previous,item.actual,release?.month,release?.micros]));
  return inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    const previous=(await db.query("SELECT digest,charge_id FROM pool_adjustments WHERE event_key=$1",[key])).rows[0];
    if(previous){
      if(previous.digest!==digest) throw Error("Conflicting reconciliation event");
      return String(previous.charge_id);
    }
    if(release){
      const adjusted=await db.query("UPDATE pool_periods SET pending_delta=pending_delta-$2 WHERE month=$1 AND pending_delta>=$2",
        [release.month,release.micros]);
      if(!adjusted.rowCount) throw Error("Pending exposure mismatch");
    }
    let id:string,delta=item.actual;
    if(external){
      if(!["infrastructure","provider-fee"].includes(item.category)) throw Error("Invalid expense category");
      id=(await db.query(`INSERT INTO charges(model,plan,pot,at,settled_at,micros,paid,input,cached,output)
        VALUES($1,'external','other',$2,clock_timestamp(),$3,true,0,0,0) RETURNING id`,
        [item.category,item.serviceAt,item.actual])).rows[0].id;
    }else{
      id=item.charge;
      const updated=await db.query(`UPDATE charges SET micros=$3,estimated=false,settled_at=clock_timestamp()
        WHERE id=$1 AND micros=$2 AND paid AND NOT held RETURNING id`,[id,item.previous,item.actual]);
      if(!updated.rowCount) throw Error("Reconcile against the current booked or estimated amount");
      delta-=item.previous;
    }
    await db.query("INSERT INTO pool_adjustments(event_key,digest,charge_id,difference) VALUES($1,$2,$3,$4)",
      [key,digest,id,delta]);
    return id;
  });
}

// Read-only independent comparison for the operator. No customer identifiers returned.
export async function ledgerDifference(pool:pg.Pool,month:string){
  return (await pool.query(`
    WITH actual AS (
      SELECT coalesce(account_id::text,'') owner_key,sum(micros) spend,
        coalesce(sum(micros) FILTER(WHERE held),0) held,
        coalesce(sum(micros) FILTER(WHERE estimated AND NOT held),0) estimated
      FROM charges WHERE paid AND at>=($1::date::timestamp AT TIME ZONE 'UTC')
        AND at<(($1::date+interval '1 month') AT TIME ZONE 'UTC') GROUP BY 1
    ), summary AS (SELECT * FROM pool_totals WHERE month=$1::date)
    SELECT count(*)::int mismatches FROM actual a FULL JOIN summary b USING(owner_key)
      WHERE coalesce(a.spend,0)<>coalesce(b.spend,0) OR coalesce(a.held,0)<>coalesce(b.held,0)
        OR coalesce(a.estimated,0)<>coalesce(b.estimated,0)`,[month])).rows[0].mismatches as number;
}

