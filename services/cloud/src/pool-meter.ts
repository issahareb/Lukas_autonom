// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction } from "./db";
import { charge, planOf, type PlanName } from "./plans";
import { finishLocked } from "./settlement";
import { meterDelta } from "./pool-policy";
import { pooling } from "./portfolio";

export const COMPUTER_MINUTE = 4_000;
export const IDLE = 3 * 60;
const idleMicros = IDLE / 60 * COMPUTER_MINUTE;
export const computerReservation = (seconds:number) =>
  Math.ceil(seconds / 60 * COMPUTER_MINUTE) + (pooling()?.enforce ? idleMicros : 0);

export function recordMeter(pool:pg.Pool,grants:ReadonlyMap<string,PlanName>,account:string,machine:string,
  sample:{up:number;cpu:number;gb:number}|undefined,reservation?:string,closing=false):Promise<number>{
    return inTransaction(pool,async db=>{
      await db.query("SELECT pg_advisory_xact_lock(726513912)");
      const {rows:[before]}=await db.query<{up:number;cpu:number;meter_generation:string;idle_hold:string|null}>(
        "SELECT up,cpu,meter_generation,idle_hold FROM computers WHERE account_id=$1 AND machine=$2 FOR UPDATE",[account,machine]);
      if(!before) return 0; // An unresolved hold remains visible for reconciliation.
      const generation=before.meter_generation;
      // A repeated delivery after a successful commit cannot advance the machine
      // again or create a second idle reservation.
      if(reservation && (await db.query("SELECT FROM pool_receipts WHERE reservation=$1",[reservation])).rowCount) return 0;
      if(!sample){
        if(reservation) await db.query("UPDATE charges SET awaiting_meter=$2 WHERE id=$1 AND held",[reservation,generation]);
        // The outstanding hold already covers this gap. Without one, register
        // a separate estimate. Never advance on a missing cumulative reading.
        await db.query(`INSERT INTO pool_meter_gaps(generation,amount)
          VALUES($1,CASE WHEN EXISTS(SELECT FROM charges WHERE held AND (id=$2 OR awaiting_meter=$1))
            THEN 0 ELSE $3::bigint END)
          ON CONFLICT(generation) DO UPDATE SET resolved_at=NULL,amount=excluded.amount`,
          [generation,before.idle_hold,idleMicros]);
        return 0;
      }
      const micros=meterDelta(before,sample);
      const settle=async(id:string,real:number)=>{
        if(await finishLocked(db,id,{real},account)!=="applied") throw Error("Computer settlement conflict");
      };
      // A late sample from a sibling must not release a newer reservation.
      if(sample.up<before.up && sample.cpu<=before.cpu){
        if(reservation) await settle(reservation,0);
        return 0;
      }
      const missing=await db.query<{id:string}>(
        "SELECT id FROM charges WHERE held AND awaiting_meter=$1 ORDER BY id FOR UPDATE",[generation]);
      const idle=before.idle_hold && (await db.query("SELECT FROM charges WHERE id=$1 AND held",[before.idle_hold])).rowCount
        ? before.idle_hold : undefined;
      const owner=reservation ?? missing.rows[0]?.id ?? idle;
      for(const row of missing.rows) if(row.id!==owner) await settle(row.id,0);
      if(idle && idle!==owner) await settle(idle,0);
      if(owner) await settle(owner,micros);
      else if(micros) {
        const current=await planOf(db,account,grants);
        await charge(db,account,current.plan.name,
          {model:"computer",pot:"strong",micros,paid:true,input:0,cached:0,output:0},undefined,current.temporary);
      }
      let next:string|null=null;
      if(!closing && pooling()?.enforce && reservation){
        // The original reservation included the idle allowance. Transfer that
        // part into one durable per-machine hold, even after worker restart.
        const {rows:[h]}=await db.query<{id:string}>(`INSERT INTO charges(account_id,plan,model,micros,paid,
          input,cached,output,pot,held,expected,at,quota_id)
          SELECT account_id,plan,'computer',$3,true,0,0,0,'strong',true,$3,clock_timestamp(),quota_id
          FROM charges WHERE account_id=$1 AND id=$2 RETURNING id`,
          [account,reservation,idleMicros]);
        next=h.id;
      }
      await db.query("UPDATE pool_meter_gaps SET resolved_at=clock_timestamp() WHERE generation=$1 AND resolved_at IS NULL",[generation]);
      await db.query(`UPDATE computers SET up=greatest(up,$2),cpu=greatest(cpu,$3),idle_hold=$4
        WHERE account_id=$1 AND meter_generation=$5`,[account,sample.up,sample.cpu,next,generation]);
      return micros;
    });
}
