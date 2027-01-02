// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type pg from "pg";
import { inTransaction } from "./db";
import { meteredMicros } from "./cost-ledger";
import { safeAmount } from "./pool-policy";

// Internal reconciliation adapter. No public route, credentials or invoice fetch.
// Supply only a stable opaque event reference, never a customer name or invoice.
export const expenseCategories = ["infrastructure","provider-fee","speech-input","speech-output","live-audio",
  "telephony","live-video","video-traffic","storage","background-service"] as const;
export type ExpenseCategory=typeof expenseCategories[number];
export type Adjustment =
  | {charge:string; previous:number; actual:number}
  | {category:ExpenseCategory; serviceAt:Date; actual:number};

const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
type Exposure = {charge:string} | {category:ExpenseCategory;serviceAt:Date;line:string};
const subject=(x:Exposure)=>hash(JSON.stringify("charge" in x ? ["charge",x.charge]
  : [x.category,x.serviceAt.toISOString(),x.line]));
type Release={ref:string;month:string;micros:number};

// Only additional unbooked cost, in micro-USD. The invoice-line ID is the
// idempotency key used later by reconcile. Do not copy amounts already held.
export async function reserveExposure(pool:pg.Pool,ref:string,item:Exposure,micros:number) {
  if("category" in item && !expenseCategories.includes(item.category)) throw Error("Invalid exposure category");
  if(!ref.trim() || !safeAmount(micros) || ("line" in item && !item.line.trim())) throw Error("Invalid exposure");
  return inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    if("line" in item && (await db.query("SELECT 1 FROM pool_adjustments WHERE event_key=$1",[hash(item.line)])).rowCount)
      throw Error("Already invoiced");
    const billed="charge" in item ? (await db.query(
      "SELECT at,operator_computer FROM charges WHERE id=$1 AND paid AND NOT held",[item.charge])).rows[0]
      : {at:item.serviceAt,operator_computer:false};
    const at=billed?.at;
    if(!at) throw Error("Missing billed service");
    const saved=await db.query(`INSERT INTO pool_risks(ref,subject,service_at,amount,operator_computer) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(ref) DO UPDATE SET ref=excluded.ref WHERE pool_risks.subject=excluded.subject
      AND pool_risks.amount=excluded.amount AND pool_risks.service_at=excluded.service_at
      AND pool_risks.cleared_by IS NULL`,[hash(ref),subject(item),at,micros,billed.operator_computer]);
    if(!saved.rowCount) throw Error("Exposure conflict");
  });
}

export async function reconcile(pool:pg.Pool,event:string,item:Adjustment,
  release?:Release) {
  if(release) safeAmount(release.micros);
  if(!event.trim()) throw Error("Missing billing reference");
  safeAmount(item.actual);
  const external="category" in item;
  if(!external) safeAmount(item.previous);

  const key=hash(event),digest=hash(JSON.stringify(external
    ? [item.category,item.serviceAt.toISOString(),item.actual,release?.month,release?.micros,...(release?.ref?[hash(release.ref)]:[])]
    : [item.charge,item.previous,item.actual,release?.month,release?.micros,...(release?.ref?[hash(release.ref)]:[])]));
  return inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    const previous=(await db.query("SELECT digest,charge_id FROM pool_adjustments WHERE event_key=$1",[key])).rows[0];
    if(previous){
      if(previous.digest!==digest) throw Error("Conflicting reconciliation event");
      return String(previous.charge_id);
    }
    const service=subject("charge" in item?item:{...item,line:event});
    if(release){
      if(!release.ref?.trim()) throw Error("Missing exposure reference");
      const adjusted=await db.query(`UPDATE pool_risks SET cleared_by=$1
        WHERE ref=$2 AND subject=$3 AND amount=$4 AND cleared_by IS NULL
          AND date_trunc('month',service_at AT TIME ZONE 'UTC')::date=$5::date
          AND ($6::bigint IS NULL OR EXISTS(SELECT FROM charges c WHERE c.id=$6
            AND date_trunc('month',c.at AT TIME ZONE 'UTC')::date=$5::date))`,
        [key,hash(release.ref),service,release.micros,release.month,"charge" in item?item.charge:null]);
      if(!adjusted.rowCount) throw Error("Pending exposure mismatch or period mismatch");
    }else if((await db.query("SELECT 1 FROM pool_risks WHERE subject=$1 AND cleared_by IS NULL",[service])).rowCount){
      throw Error("Matching exposure release required");
    }
    let id:string,delta=item.actual;
    if(!external && (await db.query("SELECT FROM vault_month WHERE charge_id=$1 AND NOT closed",[item.charge])).rowCount)
      throw Error("Vault month still open");
    if(external && item.category==="storage" && (await db.query(
      "SELECT FROM vault_month WHERE month=date_trunc('month',$1::timestamptz AT TIME ZONE 'UTC')::date AND charge_id IS NOT NULL",
      [item.serviceAt])).rowCount) throw Error("Settle the existing vault charge by ID");
    if(external){
      if(!expenseCategories.includes(item.category)) throw Error("Invalid expense category");
      id=(await db.query(`INSERT INTO charges(model,plan,pot,at,settled_at,micros,paid,input,cached,output,background)
        VALUES($1,'external','other',$2,clock_timestamp(),$3,true,0,0,0,$4) RETURNING id`,
        [item.category,item.serviceAt,item.actual,item.category==="background-service"])).rows[0].id;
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
      FROM charges WHERE paid AND NOT operator_computer AND at>=($1::date::timestamp AT TIME ZONE 'UTC')
        AND at<(($1::date+interval '1 month') AT TIME ZONE 'UTC') GROUP BY 1
    ), summary AS (SELECT * FROM pool_totals WHERE month=$1::date)
    SELECT count(*)::int mismatches FROM actual a FULL JOIN summary b USING(owner_key)
      WHERE coalesce(a.spend,0)<>coalesce(b.spend,0) OR coalesce(a.held,0)<>coalesce(b.held,0)
        OR coalesce(a.estimated,0)<>coalesce(b.estimated,0)`,[month])).rows[0].mismatches as number;
}

// First-party reconciliation only. Existing model, video and computer
// charges are settled by id. Supplemental provider lines use category.
export async function reconcileMeter(pool:pg.Pool,event:string,
  target:Exposure | {category:ExpenseCategory;serviceAt:Date} | {charge:string;previous:number},
  meter:{units:number;microsPerBlock:number;block:number},release?:Release) {
  const actual=meteredMicros(meter.units,meter.microsPerBlock,meter.block);
  if ("charge" in target) {
    if (!("previous" in target)) throw Error("Current charge amount required");
    return reconcile(pool,event,{charge:target.charge,previous:target.previous,actual},release);
  }
  if ("line" in target && target.line!==event) throw Error("Different provider reference");
  return reconcile(pool,event,{category:target.category,serviceAt:target.serviceAt,actual},release);
}
