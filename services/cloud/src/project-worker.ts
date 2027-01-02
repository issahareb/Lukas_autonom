// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {finishProject,matchesTask,validExit} from "./project-evidence";
import {randomUUID} from "node:crypto";
import type {Chats} from "./chat";
import type {Push} from "./push";
import {inTransaction} from "./db";
import {allowed} from "./permission";
import {planOf} from "./plans";
import {projectRun,type Context} from "./projects";
import {signature,stalled,type Decision} from "./project-agent";
import {WorkspaceError} from "./workbench";
import {windowSeconds} from "./project-session";

type Host=Omit<Context,"account">;
type Task={selection:string;account_id:string;id:string;worker:string;project:string;lane:string;step:number;
  last_id:string|null;instruction:string;pending:Decision|null;checkpoint:string};

export class ProjectWorker {
  constructor(private host:Host,private chats:Chats,private push:Push){}
  async tick(){
    void this.recover().catch(()=>{ /* The durable claim expires on failure. */ });
    const {pool}=this.host;
    const {rows:[t]}=await pool.query<Task>(`UPDATE project_tasks SET worker=$1,claim_until=now()+interval '30 seconds'
      WHERE id=(SELECT id FROM project_tasks t WHERE state IN ('queued','budget','executing')
        AND next_at<=now() AND (claim_until IS NULL OR claim_until<now())
        AND (last_id IS NOT NULL OR (SELECT count(*) FROM project_tasks b WHERE b.account_id=t.account_id
          AND b.claim_until>=now())<2)
        ORDER BY next_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[randomUUID()]);
    if(!t)return;
    const account=t.account_id,key=[account,t.id,t.worker];
    const controller=new AbortController();
    const live=async()=>!!(await pool.query(`SELECT 1 FROM project_tasks t JOIN sessions s ON s.digest=t.session_digest
      JOIN computer_projects p ON p.account_id=t.account_id AND p.name=t.project AND p.selection=t.selection
      JOIN accounts a ON a.id=t.account_id WHERE t.account_id=$1 AND t.id=$2 AND t.worker=$3
      AND s.account_id=t.account_id AND s.expires_at>now() AND a.stopped_at IS NULL AND a.guest_left IS NULL`,key)).rowCount
      && await allowed(pool,this.host.config,account) && (await planOf(pool,account,this.host.config.grants)).plan.computer;
    const beat=setInterval(async()=>{
      try{
        if(!await live()) controller.abort();
        else await pool.query("UPDATE project_tasks SET claim_until=now()+interval '30 seconds' WHERE account_id=$1 AND id=$2 AND worker=$3",key);
      }catch{controller.abort();}
    },5000);
    const save=async(state:string,result:string,pending:Decision|null=null,delay=0,last:string|null=null,detail?:string)=>{
      const changed=await inTransaction(pool,async db=>{
        const row=await db.query(`UPDATE project_tasks SET state=$4,result=$5,pending=$6,worker=NULL,claim_until=NULL,
          next_at=now()+make_interval(secs=>$7),last_id=$8,checkpoint=$9,changed=now(),step=step+1
          WHERE account_id=$1 AND id=$2 AND worker=$3`,[...key,state,result,pending,delay,last,t.checkpoint]);
        if(row.rowCount && detail) await db.query("INSERT INTO project_events(account_id,task,step,fingerprint,detail) VALUES($1,$2,$3,$4,$5)",
          [account,t.id,t.step,signature(t.pending!),detail.replaceAll("\0","").slice(-8000)]);
        return row.rowCount;
      });
      if(changed && ["blocked","approval","done"].includes(state))
        await this.push.tellAccount(account,state==="done"?"job":"decision").catch(()=>{});
    };
    try{
      if(!await live())return await save("blocked","Zugang oder Projektauswahl prüfen.",
        t.last_id || t.pending?.kind==="worktree"?t.pending:null,0,t.last_id);
      if(t.last_id){
        const {rows:[r]}=await pool.query("SELECT * FROM project_runs WHERE account_id=$1 AND task=$2 AND id=$3",[account,t.id,t.last_id]);
        if(!r){
          // Preserve the original pointer even if a run was removed after dispatch.
          return await save("blocked","Kein Ausführungsbeleg. Auftrag prüfen.",t.pending,0,t.last_id);
        }
        if(!matchesTask(r,t))return await save("blocked","Auftrag und Ausführung stimmen nicht überein.",t.pending,0,t.last_id);
        if(["waiting","authorized","active","stopping"].includes(r.phase))return await save("executing","",t.pending,5,t.last_id);
        if(r.observation==="done" || r.observation==="absent"){
          t.checkpoint+="\nOperator reviewed the previous step: "+r.observation+". Inspect the workspace. No retry grant.";
          return await save("queued","",null,0,null,JSON.stringify({kind:r.kind,operatorReview:r.observation}));
        }
        if(!validExit(r)){
          if(!r.dispatched && r.phase==="failed")return await save("blocked","Vor Übergabe beendet. Freigabe prüfen.",t.pending?.kind==="worktree"?t.pending:null);
          return await save("blocked","Ausführung unklar. Im Aktionsjournal klären.",t.pending,0,t.last_id);
        }
        const d=t.pending!;
        if(d.kind==="worktree" && r.code!==0)return await save("blocked",r.output.slice(-2000),d);
        let setup:Decision|null=null;
        if(d.kind==="worktree"){
          const prefs=await pool.query("SELECT setup FROM project_settings WHERE account_id=$1 AND project=$2",[account,t.project]);
          const script=prefs.rows[0]?.setup;
          if(script) setup={kind:"terminal",source:script,checkpoint:"Einrichtung ausführen"};
        }
        const detail=JSON.stringify({kind:d.kind,name:d.name,command:d.kind==="terminal"?d.source?.slice(0,1000):undefined,
          exit:r.code,output:d.kind==="preview" && !r.code?JSON.parse(r.output).dom:r.output.slice(-6500)});
        return await save("queued","",setup,0,null,detail);
      }
      let d=t.pending;
      if(!d){
        const recent=(await pool.query("SELECT fingerprint,detail FROM project_events WHERE account_id=$1 AND task=$2 ORDER BY step DESC LIMIT 6",[account,t.id])).rows.reverse();
        const memory=(await pool.query("SELECT checkpoint FROM project_tasks WHERE account_id=$1 AND project=$2 AND state='done' ORDER BY changed DESC LIMIT 3",[account,t.project])).rows;
        d=await this.chats.projectStep(account,t.id,t.step,t.instruction,t.checkpoint,recent.map(x=>x.detail),memory.map(x=>x.checkpoint),controller)??null;
        if(!d)return await save("budget","Warte auf verfügbares Kontingent.",null,90);
        t.checkpoint=d.checkpoint;
        if(d.kind==="done"||d.kind==="ask")return await save(d.kind==="done"?"done":"blocked",d.source!.slice(0,16000));
        if(stalled(recent.map(x=>x.fingerprint),signature(d)))return await save("blocked","Wiederholte Aktion. Bitte Fortschritt prüfen.");
        if(["install","download"].includes(d.kind)){
          const detail=JSON.stringify({step:t.step,kind:d.kind,name:d.name,source:d.source});
          if(detail.length>16000)return await save("blocked","Anfrage zu groß.");
          return await save("approval",detail,d);
        }
      }
      controller.signal.throwIfAborted();
      const requestID=randomUUID();
      const saved=await pool.query(`UPDATE project_tasks SET state='executing',pending=$4,last_id=$5,checkpoint=$6
        WHERE account_id=$1 AND id=$2 AND worker=$3 AND claim_until>now() AND instruction=$7`,[...key,d,requestID,t.checkpoint,t.instruction]);
      if(!saved.rowCount)return await save("queued","",t.pending?.kind==="worktree"?t.pending:null);
      const {checkpoint,...op}=d;
      try{
        await projectRun({...this.host,account},{...op,requestID,project:t.project},controller,
          {direct:false,task:t.id,lane:t.lane,approved:true,live});
      }catch(e){
        if(e instanceof WorkspaceError){
          const committed=await pool.query("SELECT dispatched FROM project_runs WHERE account_id=$1 AND id=$2",[account,requestID]);
          if(committed.rows[0]?.dispatched)return await save("executing","",d,0,requestID);
          if(["shared","monthly"].includes(e.reason))return await save("budget",e.message,d,90);
          if(e.reason==="busy")return await save("queued","",d,8);
          if(e.reason!=="unknown")return await save("blocked",e.message);
        }
      }
      await save("executing","",d,0,requestID);
    }catch{
      // Keep any durable last_id, even when dispatch committed just before a
      // database disconnect. A stale worker cannot detach its successor.
      await pool.query(`UPDATE project_tasks SET worker=NULL,claim_until=NULL,
        state=CASE WHEN last_id IS NULL THEN 'blocked' ELSE 'executing' END,
        result='Unterbrochen. Ausführungsbeleg wird abgeglichen.',next_at=now()+interval '10 seconds'
        WHERE account_id=$1 AND id=$2 AND worker=$3`,key);
    }finally{clearInterval(beat);}
  }

  private async recover(){
    const {pool,config,machines}=this.host;
    const {rows:[r]}=await pool.query(`UPDATE project_runs SET holder=$1,heartbeat=now()
      WHERE (account_id,id)=(SELECT account_id,id FROM project_runs WHERE phase IN ('active','stopping','waiting','authorized')
      AND heartbeat<now()-interval '20 seconds' ORDER BY heartbeat FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[randomUUID()]);
    if(!r)return;
    const account=r.account_id,key=[account,r.id,r.holder], c=new AbortController();
    let code:number|null=null,tail=String(r.output),phase="unknown";
    if(["waiting","authorized"].includes(r.phase))tail="Chat interrupted before dispatch. Request a new approval.";
    const live=async()=>!!(await pool.query(`UPDATE project_runs r SET heartbeat=now() FROM accounts a
      WHERE r.account_id=$1 AND r.id=$2 AND r.holder=$3 AND r.phase='active' AND a.id=r.account_id
      AND a.guest_left IS NULL AND a.stopped_at IS NULL AND EXISTS(SELECT 1 FROM computer_projects p
        WHERE p.account_id=r.account_id AND p.selection=r.selection AND p.name=r.project)
      AND EXISTS(SELECT 1 FROM sessions s WHERE s.account_id=r.account_id AND s.expires_at>now()
        AND (s.digest=r.owner_session OR EXISTS(SELECT 1 FROM project_tasks t WHERE t.account_id=r.account_id
          AND t.session_digest=s.digest AND t.id=r.task AND t.last_id=r.id AND t.state='executing')
        OR EXISTS(SELECT 1 FROM computer_delegations d WHERE d.turn_id=r.turn_id AND d.account_id=r.account_id
          AND d.session_digest=s.digest AND d.selection=r.selection AND d.expires_at>now())))`,key)).rowCount
      && await allowed(pool,config,account) && (await planOf(pool,account,config.grants)).plan.computer;
    const watch=setInterval(()=>void live().then(ok=>{if(!ok)c.abort();},()=>c.abort()),3000);
    try{
      if(!r.dispatched || !r.input_digest || !r.target_digest || !r.shell || !r.bill || !r.machine || !r.work_lease || !["terminal","interactive"].includes(r.kind) || !await live())return;
      const run=await machines.reattach(account,r.machine,r.work_lease,r.bill,{
        seconds:windowSeconds,signal:c.signal,continuous:{id:r.id,holder:r.holder,freeDailyUsd:config.freeDailyUsd,background:!!r.task,attach:r.shell},
        terminal:{output:chunk=>{tail=(tail+chunk).slice(-32768);},input:r.kind!=="interactive"?undefined:async()=>{
          const row=await pool.query(`WITH old AS (SELECT input FROM project_runs WHERE account_id=$1 AND id=$2 AND holder=$3
            AND phase='active' AND input<>'' FOR UPDATE) UPDATE project_runs r SET input='' FROM old
            WHERE account_id=$1 AND id=$2 AND holder=$3 RETURNING old.input`,key);
          return row.rows[0]?.input??"";
        }}
      });
      if(!run.late && !c.signal.aborted && run.code!=null){code=run.code;phase=code===0?"done":"failed";}
    }catch{phase="unknown";}
    finally{
      clearInterval(watch);
      if(!r.dispatched && code===null && r.input_digest)phase="failed";
      await finishProject(pool,account,r.id,r.holder,{phase,code,output:tail.replaceAll("\0",""),truncated:r.truncated});
      if(phase!=="unknown"){
        await pool.query("UPDATE ide_runs SET until_at=now() WHERE account_id=$1 AND request_id=$2",[account,r.id]);
        await pool.query("DELETE FROM computer_work WHERE account_id=$1 AND id=$2 AND machine=$3",[account,r.work_lease,r.machine]);
      }
    }
  }
}
