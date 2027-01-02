// SPDX-License-Identifier: AGPL-3.0-only
import { evidenceHash,observed } from "@workspace/lukas-core/agent/execution-evidence";
import type { Db } from "./db";
import type { Decision } from "./project-agent";

export function projectBinding(account:string,project:string,lane:string|null,selection:string|null,
  task:string|null,op:{kind:string;name?:string;source?:string;sha?:string}) {
  const {kind,name="",source="",sha=""}=op;
  const target=evidenceHash([account,project,lane,selection,task]);
  const input=evidenceHash([kind,name,source,sha]);
  // Selection epochs and grant rotations must not release a pending operation.
  const key=kind==="install"?source.trim().split(/\s+/).sort():kind==="terminal"?source.trim():
    ["edit","download","publish"].includes(kind)?null:source;
  return {input,target,effect:evidenceHash([account,project,lane,kind,name,key])};
}

type End={phase:string;code:number|null;output:string;truncated:boolean};
function signed(r:any,end:End) {
  return observed({tool:r.kind,action:r.id,attempt:r.attempt_nonce,input:r.input_digest,target:r.target_digest},
    end.phase==="unknown"?"unconfirmed":end.code===null?"not_started":"process_exit",end,r.shell??r.id);
}

// A replacement worker may attach to the same process, but only the current
// holder may publish the terminal result. No task checkpoint accepts plain text.
export async function finishProject(db:Db,account:string,id:string,holder:string,end:End) {
  const r=(await db.query("SELECT * FROM project_runs WHERE account_id=$1 AND id=$2 AND holder=$3",[account,id,holder])).rows[0];
  if(!r)throw Error("Project claim changed");
  if(r.dispatched && (end.code===null || r.phase==="stopping"))end.phase="unknown";
  if(!r.dispatched && r.input_digest && end.code===null)end.phase="failed";
  const evidence=signed(r,end);
  const closed=await db.query(`UPDATE project_runs SET phase=$4,output=$5,code=$6,truncated=$7,evidence=$8,
    heartbeat=now(),input='',proposal=NULL WHERE account_id=$1 AND id=$2 AND holder=$3
    AND attempt_nonce=$9 AND phase IN ('waiting','authorized','active','stopping')`,
    [account,id,holder,end.phase,end.output,end.code,end.truncated,evidence,r.attempt_nonce]);
  if(closed.rowCount!==1)throw Error("Superseded project receipt");
}

export function validExit(r:any) {
  if(!r?.input_digest || !r.target_digest || !r.dispatched || !Number.isInteger(r.code) ||
    r.phase!==(r.code===0?"done":"failed"))return false;
  const {phase,output,code,truncated}=r;
  return r.evidence?.seal===signed(r,{phase,output,code,truncated}).seal;
}
export function matchesTask(r:any,t:{account_id:string;id:string;project:string;lane:string;selection:string;pending:Decision|null}){
  if(!t.pending || !r || r.task!==t.id || r.kind!==t.pending.kind)return false;
  const b=projectBinding(t.account_id,t.project,t.lane,t.selection,t.id,t.pending);
  return b.input===r.input_digest && b.target===r.target_digest;
}

// A bridge/chat record can outlive its originating chat. Reconcile only the
// exact authenticated run; never send input, reset the computer or buy time.
export async function reconcileProjects(db:Db,account?:string){
  const found=await db.query(`SELECT r.*,a.revision AS chat_revision FROM project_runs r JOIN chat_actions a
    ON a.account_id=r.account_id AND a.execution_id=r.id AND a.tool='computer_project'
    WHERE a.state IN ('running','uncertain') AND r.phase IN ('done','failed')
      AND a.changed_at<now()-interval '15 minutes' AND ($1::uuid IS NULL OR r.account_id=$1) ORDER BY r.heartbeat LIMIT 100`,[account??null]);
  for(const r of found.rows)if(validExit(r)){
    await db.query(`UPDATE chat_actions SET state='done',evidence=$4,changed_at=now()
      WHERE account_id=$1 AND execution_id=$2 AND revision=$3 AND state IN ('uncertain','running')
      AND changed_at<now()-interval '15 minutes'`,[r.account_id,r.id,r.chat_revision,r.evidence]);
  }
}
