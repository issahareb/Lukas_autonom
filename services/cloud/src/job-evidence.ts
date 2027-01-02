// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { evidenceHash, observed } from "@workspace/lukas-core/agent/execution-evidence";
import { inTransaction, type Db } from "./db";
import type { Job } from "./jobs";
import type { ToolResult } from "./tools";

// The only scheduled write allowed today. Commit the memory and its step
// together. A lost run lease cannot publish an orphaned memory.
export async function saveJobMemory(pool:pg.Pool,job:Job,args:Record<string,unknown>,signal:AbortSignal,
  save:(client:Db)=>Promise<ToolResult>):Promise<ToolResult>{
  return inTransaction(pool,async db=>{
    const account=job.account,task=evidenceHash(["job",account,job.run]);
    const input=evidenceHash(["save_memory",args.fact]),target=evidenceHash([account,"facts"]);
    const live=await db.query(`SELECT FROM accounts a JOIN jobs j ON j.account_id=a.id JOIN runs r ON r.job_id=j.id
      WHERE a.id=$1 AND j.id=$2 AND r.id=$3 AND r.worker=$4 AND r.ended_at IS NULL
      AND r.held_until>now() AND a.stopped_at IS NULL FOR UPDATE OF a,j,r`,[account,job.id,job.run,job.worker]);
    if(!live.rowCount)throw Error("Stale job worker");
    signal.throwIfAborted();
    const prior=await db.query("SELECT FROM chat_actions WHERE account_id=$1 AND task_key=$2 AND input_digest=$3 AND state='done'",[account,task,input]);
    if(prior.rowCount)return {ok:true,text:"Memory already recorded in this run. No new write."};
    const action=randomUUID(),revision=randomUUID();
    const result=await save(db);
    if(!result.ok)return result;
    const evidence=observed({action,attempt:revision,input,target,tool:"save_memory"},"memory_committed",result.text);
    signal.throwIfAborted();
    await db.query(`INSERT INTO chat_actions(account_id,tool,fingerprint,revision,state,execution_id,task_key,slot,input_digest,target_digest,evidence)
      SELECT $1,'save_memory',$2,$3,'done',$4,$5,count(*)::int,$6,$7,$8 FROM chat_actions
      WHERE account_id=$1 AND task_key=$5`,[account,evidenceHash([task,input]),revision,action,task,input,target,evidence]);
    return result;
  });
}
