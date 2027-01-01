// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction } from "./db";
import { charge, planOf, operatorEntitlement, type PlanName } from "./plans";
import { finishLocked } from "./settlement";
import { computerResources, meterDelta } from "./pool-policy";
import { logger } from "@workspace/lukas-core/logger";
import { pooling } from "./portfolio";

import { COMPUTER_MINUTE, IDLE, idleMicros } from "./computer-budget";
export { COMPUTER_MINUTE, IDLE };
export const computerReservation = (seconds:number) =>
  Math.ceil(seconds / 60 * COMPUTER_MINUTE) + (pooling()?.enforce ? idleMicros : 0);

// Uptime and CPU are cumulative. A sample can include an older guest or even
// the host. Limit the interval by a second, independent clock and the VM shape.
// The small tolerance covers the resolution of /proc and sampling across ticks.
export function boundedReading(before: {up:number;cpu:number;elapsed:number|null},
    sample:{up:number;cpu:number;gb:number}) {
  if (before.elapsed === null) return 0; // first observation of a pre-migration VM
  const seconds = Math.min(Math.max(0, sample.up-before.up), Math.max(0,before.elapsed)+0.05);
  const cpu = Math.min(Math.max(0, sample.cpu-before.cpu), computerResources.cpu*(seconds+0.02));
  const memoryGB = Math.min(sample.gb, computerResources.memoryGB);
  const amount = meterDelta({up:0,cpu:0},{up:seconds,cpu,gb:memoryGB});
  if (seconds < sample.up-before.up || cpu < sample.cpu-before.cpu || memoryGB < sample.gb)
    logger.warn("Computer reading limited to elapsed time and allocated resources");
  return amount;
}

export function recordMeter(pool:pg.Pool,grants:ReadonlyMap<string,PlanName>,account:string,machine:string,
  sample:{up:number;cpu:number;gb:number}|undefined,reservation?:string,closing=false):Promise<number>{
    return inTransaction(pool,async db=>{
      await db.query("SELECT pg_advisory_xact_lock(726513912)");
      const {rows:[before]}=await db.query<{up:number;cpu:number;elapsed:number|null;meter_generation:string;idle_hold:string|null}>(
        `SELECT up,cpu,meter_generation,idle_hold,
          extract(epoch FROM clock_timestamp()-metered_at)::float8 AS elapsed
          FROM computers WHERE account_id=$1 AND machine=$2 FOR UPDATE`,[account,machine]);
      if(!before) return 0; // An unresolved hold remains visible for reconciliation.
      const generation=before.meter_generation;
      // A repeated delivery after a successful commit cannot advance the machine
      // again or create a second idle reservation.
      if(reservation && (await db.query("SELECT FROM pool_receipts WHERE reservation=$1",[reservation])).rowCount) return 0;
      // Keep origin, quota and time even for zero-cost samples. A zero
      // settlement deletes its original row, so read it before settling.
      const current = reservation ? (await db.query<{
        plan:string; quota_id:string; operator_computer:boolean; at:string;
      }>(`SELECT plan,quota_id,operator_computer,at::text FROM charges
           WHERE id=$1 AND account_id=$2 AND model='computer' AND held FOR UPDATE`,
        [reservation,account])).rows[0] : undefined;
      if (reservation && !current) throw Error("Missing computer reservation");
      if(!sample){
        if(reservation) await db.query("UPDATE charges SET awaiting_meter=$2 WHERE id=$1 AND held",[reservation,generation]);
        // The outstanding hold already covers this gap. Without one, register
        // a separate estimate. Never advance on a missing cumulative reading.
        await db.query(`INSERT INTO pool_meter_gaps(generation,amount,operator_computer)
          SELECT $1,CASE WHEN count(*)>0 THEN 0 ELSE $3::bigint END,coalesce(bool_or(operator_computer),false)
          FROM charges WHERE held AND (id=$2 OR awaiting_meter=$1)
          ON CONFLICT(generation) DO UPDATE SET resolved_at=NULL,amount=excluded.amount,
            operator_computer=excluded.operator_computer`,
          [generation,before.idle_hold,idleMicros]);
        return 0;
      }
      const micros=boundedReading(before,sample);
      const settle=async(id:string,real:number)=>{
        if(await finishLocked(db,id,{real},account)!=="applied") throw Error("Computer settlement conflict");
      };
      // A late sample from a sibling must not release a newer reservation.
      if(sample.up<before.up || (sample.up===before.up && sample.cpu<before.cpu)){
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
          {model:"computer",pot:"strong",micros,paid:true,input:0,cached:0,output:0},undefined,current.temporary,operatorEntitlement(current));
      }
      let next:string|null=null;
      if(!closing && current && (current.operator_computer || pooling()?.enforce)){
        // The original reservation included the idle allowance. Transfer that
        // part into one durable per-machine hold, even after worker restart.
        const {rows:[h]}=await db.query<{id:string}>(`INSERT INTO charges(account_id,plan,model,micros,paid,
          input,cached,output,pot,held,expected,at,quota_id,operator_computer)
          VALUES($1,$2,'computer',$3,true,0,0,0,'strong',true,$3,$4,$5,$6) RETURNING id`,
          [account,current.plan,idleMicros,current.at,current.quota_id,current.operator_computer]);
        next=h.id;
      }
      await db.query("UPDATE pool_meter_gaps SET resolved_at=clock_timestamp() WHERE generation=$1 AND resolved_at IS NULL",[generation]);
      await db.query(`UPDATE computers SET up=greatest(up,$2),cpu=greatest(cpu,$3),idle_hold=$4, metered_at=clock_timestamp()
        WHERE account_id=$1 AND meter_generation=$5`,[account,sample.up,sample.cpu,next,generation]);
      return micros;
    });
}
