// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {finishProject,projectBinding} from "./project-evidence";
import {windowSeconds} from "./project-session";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { install, isSource, offline, quote, type Computers } from "./computer";
import type { Config } from "./config";
import { digest } from "./secrets";
import { inTransaction } from "./db";
import { available } from "./modules";
import { allowed } from "./permission";
import { planOf } from "./plans";
import type { Outside } from "./tools";
import { runPrepared, WorkspaceError } from "./workbench";
import { projectName, projectProgram } from "./project-program";
import { bounded, github, selectedFiles, review, validRepo, validRef, type Origin } from "./project-git";

export type Context={pool:pg.Pool; config:Config; machines:Computers; web:Outside; account:string};
type Selection={name:string;selection:string;origin:Origin|null};
export const projectActions=["propose_task","preview","terminal","open","edit","setup","install","download","changes","snapshot","snapshots","review"];
const manual=["create","checkout","archive","unarchive","interactive","restore","publish"];
const uuid=(s:unknown):s is string=>typeof s==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
function invalid(reason="Invalid project request"):never {throw new WorkspaceError(400,"fields",reason);}
export async function selection(pool:pg.Pool,account:string) {
  return (await pool.query<Selection>("SELECT name,selection,origin FROM computer_projects WHERE account_id=$1 AND selection IS NOT NULL",[account])).rows[0];
}
async function select(pool:pg.Pool,account:string,name:string,create?:{origin:Origin|null}) {
  await inTransaction(pool,async db=>{
    const row=await db.query("SELECT id FROM accounts WHERE id=$1 AND stopped_at IS NULL AND guest_left IS NULL FOR UPDATE",[account]);
    if(!row.rowCount) invalid();
    if(create) await db.query("INSERT INTO computer_projects(account_id,name,origin) VALUES($1,$2,$3)",[account,name,create.origin]);
    await db.query("UPDATE computer_projects SET selection=NULL,autonomy_session=NULL,autonomy_link=NULL WHERE account_id=$1 AND selection IS NOT NULL",[account]);
    if(name && !(await db.query("UPDATE computer_projects SET selection=$3 WHERE account_id=$1 AND name=$2",[account,name,randomUUID()])).rowCount) invalid();
    await db.query("UPDATE computer_delegations SET expires_at=now() WHERE account_id=$1 AND expires_at>now()",[account]);
  });
}
export async function projectState(pool:pg.Pool,account:string,session:string,link:unknown) {
  const {rows:projects}=await pool.query("SELECT name,selection,origin,coalesce(autonomy_session=$2 AND autonomy_link=$3,false) AS autonomous FROM computer_projects WHERE account_id=$1 ORDER BY name",[account,digest(session),uuid(link)?link:null]);
  const {rows:runs}=await pool.query(
    "SELECT id,project,kind,phase,code,proposal,units::float8 AS micros FROM project_runs WHERE account_id=$1 AND (heartbeat>now()-interval '30 days' OR phase IN ('active','waiting','authorized')) ORDER BY (phase IN ('waiting','authorized','active')) DESC,created DESC LIMIT 50",[account]);
  const {rows:tasks}=await pool.query(`SELECT t.id,t.project,t.lane,t.state,t.instruction,t.result,t.checkpoint,t.step,t.model_units::float8 AS "modelMicros",t.last_model AS "lastModel",
    t.computer_units::float8 AS micros
    FROM project_tasks t WHERE t.account_id=$1 ORDER BY (state NOT IN ('done','stopped')) DESC,changed DESC LIMIT 100`,[account]);
  const {rows:settings}=await pool.query("SELECT project,hosts,setup FROM project_settings WHERE account_id=$1",[account]);
  const {rows:backups}=await pool.query("SELECT b.id,b.name FROM project_backups b JOIN vault_files f ON b.account_id=f.account_id AND b.id=f.id WHERE b.account_id=$1 AND f.ready ORDER BY b.created DESC",[account]);
  const {rows:[git]}=await pool.query("SELECT sealed IS NOT NULL AS linked, CASE WHEN until_at>now() THEN code END AS code FROM project_github WHERE account_id=$1",[account]);
  return {projects,runs,tasks,settings,backups,git};
}
export async function control(pool:pg.Pool,account:string,b:Record<string,unknown>,session:string) {
  const {action,id,value}=b;
  if(action==="select" && (value==="" || projectName(value))) return select(pool,account,value);
  if(!uuid(id)) invalid();
  if(typeof value==="string" && value.length<=16000 && !value.includes("\0")){
    if(action==="task" && value.trim() && uuid(b.requestID)){
      const inserted=await pool.query(`INSERT INTO project_tasks(id,account_id,project,lane,instruction,session_digest,selection,pending)
        SELECT $2,$1,name,$3,$4,$5,selection,'{"kind":"worktree","checkpoint":"Prepare workspace"}'::jsonb
        FROM computer_projects WHERE account_id=$1 AND selection=$6 ON CONFLICT DO NOTHING`,[account,b.requestID,"task-"+b.requestID,value,digest(session),id]);
      if(!inserted.rowCount) invalid();
      return;
    }
    if(action==="settings"){
      const [domains,...lines]=value.split("\n");
      const hosts=domains.trim().toLowerCase().split(/[, ]+/).filter(Boolean);
      if(hosts.some(host=>!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host)))invalid();
      const saved=await pool.query(`INSERT INTO project_settings(account_id,project,hosts,setup)
        SELECT $1,name,$3,$4 FROM computer_projects WHERE account_id=$1 AND selection=$2
        ON CONFLICT(account_id,project) DO UPDATE SET hosts=excluded.hosts,setup=excluded.setup`,[account,id,hosts,lines.join("\n")]);
      if(!saved.rowCount)invalid();
      return;
    }
    if(action==="steerTask" && value.trim()){
      const changed=await pool.query(`UPDATE project_tasks SET instruction=instruction||chr(10)||$3,changed=now()
        WHERE account_id=$1 AND id=$2 AND state IN ('queued','executing','budget') AND length(instruction)+length($3)<32000`,[account,id,value]);
      if(!changed.rowCount)invalid("Task unavailable or instruction too long");
      return;
    }
    if(action==="haltTask"){
      await pool.query("UPDATE project_tasks SET state='stopped',worker=NULL,changed=now() WHERE account_id=$1 AND id=$2 AND state NOT IN ('done','stopped')",[account,id]);
      return;
    }
    if(action==="resumeTask" || action==="acceptTask"){
      const resumed=await pool.query(`UPDATE project_tasks t SET state='queued',worker=NULL,next_at=now(),claim_until=NULL,changed=now(),
        instruction=CASE WHEN $4 AND $3<>'' THEN t.instruction||chr(10)||$3 ELSE t.instruction END,
        selection=p.selection,session_digest=$5,result='',last_id=t.last_id
        FROM computer_projects p WHERE t.account_id=$1 AND t.id=$2 AND p.account_id=t.account_id
        AND p.name=t.project AND p.selection IS NOT NULL
         AND (t.last_id IS NULL OR (t.selection=p.selection AND EXISTS (SELECT FROM project_runs r
           WHERE r.account_id=t.account_id AND r.task=t.id AND r.id=t.last_id AND
             (r.phase IN ('done','failed') OR r.observation IS NOT NULL))))
         AND (NOT $4 OR $3='' OR length(t.instruction)+length($3)<32000) AND (coalesce(t.pending->>'kind','') NOT IN ('install','download') OR (t.selection=p.selection AND t.session_digest=$5)) AND (($4 AND t.state IN ('blocked','budget')) OR
         (NOT $4 AND t.state='approval' AND t.result=$3 AND t.selection=p.selection))`,
        [account,id,value,action==="resumeTask",digest(session)]);
      if(!resumed.rowCount) invalid("Task or project changed");
      return;
    }
  }
  if(action==="autonomy" && (uuid(value)||value==="off")) {
    await inTransaction(pool,async db=>{
      const changed=await db.query("UPDATE computer_projects SET autonomy_session=$3,selection=$4,autonomy_link=$5 WHERE account_id=$1 AND selection=$2",[account,id,value!=="off"?digest(session):null,randomUUID(),value==="off"?null:value]);
      if(!changed.rowCount) invalid("Selection changed");
      await db.query("UPDATE computer_delegations SET expires_at=now() WHERE account_id=$1 AND expires_at>now()",[account]);
    });
    return;
  }
  const ids=[account,id];
  if(action==="stop") {
    await pool.query("UPDATE project_runs SET phase='stopping',input='' WHERE account_id=$1 AND id=$2 AND phase IN ('active','waiting','authorized')",ids);
    await pool.query("UPDATE ide_runs SET cancelled=true WHERE account_id=$1 AND request_id=$2",ids);
  } else if(action==="input" && typeof value==="string" && value.length<=4096) {
    const changed=await pool.query("UPDATE project_runs SET input=input||$3 WHERE account_id=$1 AND id=$2 AND kind='interactive' AND phase='active' AND length(input)<8192",[...ids,value]);
    if(!changed.rowCount) invalid();
  } else if(action==="approve" && typeof value==="string") {
    const changed=await pool.query("UPDATE project_runs SET phase='authorized' WHERE account_id=$1 AND id=$2 AND phase='waiting' AND proposal->>'detail'=$3",[...ids,value]);
    if(!changed.rowCount) invalid("Approval expired");
  } else invalid();
}

export async function projectRun(ctx:Context, b:Record<string,unknown>, cancel:AbortController,
  caller:{direct:true;session:string;token:string;live:()=>Promise<boolean>;accepted:()=>void}|{direct:false;live:()=>Promise<boolean>;turn?:string;bridge?:{input:string;attempt:string};task?:string;lane?:string;approved?:boolean;accepted?:()=>void}) {
  const {pool,account,config,machines,web}=ctx;
  const {kind,requestID:id,project,source="",name="",sha=""}=b;
  if(!projectName(project)||!uuid(id)||typeof kind!=="string"||
     !(!caller.direct && caller.task && kind==="worktree" || projectActions.includes(kind)||caller.direct && manual.includes(kind))||
     typeof source!=="string"||source.includes("\0")||Buffer.byteLength(source)>262144||
     typeof name!=="string"||name.length>512||name.includes("\0")||typeof sha!=="string"||
     (sha!==""&&!/^[a-f0-9]{64}$/.test(sha))||
     Object.keys(b).some(k=>!["kind","requestID","project","source","name","sha"].includes(k))) invalid();
  const creating=kind==="unarchive"||kind==="checkout"||kind==="create";
  const current=await selection(pool,account);
  if(!creating && current?.name!==project) invalid("Select this project first");
  if(creating && (await pool.query("SELECT 1 FROM computer_projects WHERE account_id=$1 AND name=$2",[account,project])).rowCount)
    invalid("Choose a new project");
  if(kind==="propose_task"){
    if(caller.direct || caller.task || !current || !source.trim() || source.length>12000 || !await caller.live() || !await allowed(pool,config,account))invalid();
    // Chat can only draft. A signed-in user binds the task to their session by
    // accepting the exact text while this project is still selected.
    const queued=await pool.query(`INSERT INTO project_tasks(id,account_id,project,lane,instruction,selection,pending,state,result)
      SELECT $2,$1,name,$3,$4,selection,'{"kind":"worktree","checkpoint":"Prepare workspace"}'::jsonb,'approval',$4
        FROM computer_projects WHERE account_id=$1 AND selection=$5 AND name=$6 ON CONFLICT DO NOTHING`,
      [account,id,"task-"+id,source,current.selection,project]);
    if(!queued.rowCount)invalid();
    return {code:0,lost:false,timedOut:false,truncated:false,micros:0,output:"Proposal "+id+" awaits user confirmation in Projects. No work has started. Do not resubmit."};
  }
  const token=caller.direct ? caller.token : "";
  let origin=kind==="unarchive"?null:current?.origin??null;
  const publishing=kind==="review"||kind==="publish";
  const seconds=windowSeconds;
  const holder=randomUUID(), task=caller.direct?undefined:caller.task;
  const lane=caller.direct?undefined:caller.lane;
  if(lane && !projectName(lane)) invalid();
  const mode=publishing?"export":kind;
  const args=[mode,lane??project,id];
  if(kind==='worktree')args.push(project);
  if(kind==='preview')args.push(name||'index.html');
  let stdin:Buffer|undefined, approval="", installer:string|undefined;
  let load:((signal:AbortSignal)=>Promise<Buffer>)|undefined;
  if(kind==="unarchive"){
    if(!uuid(source))invalid();
    load=async()=> (await import("./project-backups")).readArchive(pool,account,source);
  }else if(kind==="archive" && !(await import("./vault-storage")).objectStore()){
    invalid("Enable cloud file storage first");
  }else if(kind==="terminal") {
    if(!source.trim() || Buffer.byteLength(source)>60000) invalid();
    stdin=Buffer.from(source);
  } else if(kind==="install") {
    const names=source.trim().split(/\s+/);
    if(!isSource(name)||names.length>150) invalid("Choose up to 150 named packages");
    const groups:string[]=[];
    for(let i=0;i<names.length;i+=15) {
      const command=install(name,names.slice(i,i+15),lane??project);
      if(!command) invalid("Use package names without URLs or options");
      groups.push("("+command+")");
    }
    installer=groups.join(" && ");
    approval=name+" · "+names.join(" ");
  } else if(kind==="download") {
    let url:URL;
    try {url=new URL(source);} catch {invalid();}
    if(!available("computer_download")||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name+source)||url.protocol!=="https:"||url.username||url.password||url.hash||source.length>1024||!name) invalid();
    const policy=await pool.query("SELECT hosts FROM project_settings WHERE account_id=$1 AND project=$2",[account,project]);
    const hosts:string[]=policy.rows[0]?.hosts??[];
    if(hosts.length && (!hosts.includes(url.hostname)||url.port))invalid("Host not approved");
    approval=url.href+" → "+name;
    load=async signal=>Buffer.from(JSON.stringify({name,source:(await bounded(await web.open(url.href,signal,true),8_000_000)).toString("base64")}));
  } else if(kind==="checkout") {
    if(!validRepo(name)||!validRef(source)) invalid();
    load=async signal=>{
      const clone=await github(name,token,signal).clone(source);
      origin={repo:name,base:source,commit:clone.commit};
      args.push(clone.commit);
      return clone.pack;
    };
  } else if(kind==="restore") {
    if(!uuid(source)||!projectName(name)) invalid();
    args.push(source,name);
  } else if(kind==="edit"||kind==="open") {
    if(!name) invalid();
    stdin=Buffer.from(JSON.stringify({name,source,sha}));
  } else if(publishing) {
    if(!origin || !validRef(name) || !name.startsWith("lukas/") || kind==="publish" && (!token||!sha)) invalid();
    args.push(origin.commit);
  } else if(kind==="changes" && origin) args.push(origin.commit);
  const ids=[account,id];
  const waiting=!!approval && !caller.direct && !caller.approved;
  const binding=projectBinding(account,project,lane??null,current?.selection??null,task??null,{kind,name,source,sha});
  const inserted=await pool.query("INSERT INTO project_runs(account_id,id,project,kind,phase,proposal,turn_id,selection,owner_session,task,holder,lane,input_digest,target_digest,effect_key,bridge_digest,bridge_nonce) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT DO NOTHING",
    [...ids,project,kind,waiting?"waiting":"active",waiting?{detail:approval}:null,caller.direct?null:caller.turn??null,current?.selection??null,caller.direct?digest(caller.session):null,task??null,holder,lane??null,binding.input,binding.target,binding.effect,caller.direct?null:caller.bridge?.input??null,caller.direct?null:caller.bridge?.attempt??null]);
  if(!inserted.rowCount) throw new WorkspaceError(409,"duplicate","Check the previous run");
  caller.accepted?.();
  const live=async()=>{
    if(cancel.signal.aborted || !await caller.live() || !await allowed(pool,config,account)) return false;
    if(task && !(await pool.query(`SELECT FROM project_tasks WHERE account_id=$1 AND id=$2 AND last_id=$3
      AND state='executing' AND selection=$4 AND claim_until>now()`,[account,task,id,current?.selection])).rowCount)return false;
    const active=await pool.query("SELECT 1 FROM project_runs r JOIN accounts a ON a.id=r.account_id WHERE r.account_id=$1 AND r.id=$2 AND r.holder=$3 AND phase IN ('waiting','authorized','active') AND a.stopped_at IS NULL AND a.guest_left IS NULL",[...ids,holder]);
    return !!active.rowCount && (await selection(pool,account))?.selection===current?.selection;
  };
  let tail="",dirty=false,flushing=false;
  const flush=setInterval(async()=>{
    if(!dirty||flushing) return;
    flushing=true;dirty=false;
    try {await pool.query("UPDATE project_runs SET output=$3 WHERE account_id=$1 AND id=$2 AND holder=$4 AND phase='active'",[...ids,tail,holder]);}
    catch {cancel.abort();} finally {flushing=false;}
  },750);
  const heartbeat=setInterval(()=>void pool.query("UPDATE project_runs SET heartbeat=now() WHERE account_id=$1 AND id=$2 AND holder=$3",[...ids,holder]).then(r=>{if(!r.rowCount)cancel.abort();},()=>cancel.abort()),5000);
  const terminal=kind==="terminal"||kind==="interactive" ? {
    output:(chunk:string)=>{tail=(tail+chunk.replaceAll("\0","")).slice(-32768);dirty=true;},
    input:kind!=="interactive"?undefined:async()=>{
      const v=await pool.query<{input:string}>("WITH old AS (SELECT input FROM project_runs WHERE account_id=$1 AND id=$2 AND holder=$3 AND phase='active' AND input<>'' FOR UPDATE) UPDATE project_runs r SET input='' FROM old WHERE r.account_id=$1 AND r.id=$2 AND r.holder=$3 RETURNING old.input",[...ids,holder]);
      return v.rows[0]?.input??"";
    }
  }:undefined;
  let truncated=false,effect=false,phase="failed",output="",code:number|null=null;
  try {
    if(waiting) {

      for(;;) {
        if(!await live()) invalid("Approval expired or denied");
        if((await pool.query("UPDATE project_runs SET phase='active' WHERE account_id=$1 AND id=$2 AND phase='authorized' AND holder=$3",[...ids,holder])).rowCount) break;
        await pause(2500,undefined,{signal:cancel.signal});
      }
    }
    const prepared={
      get command(){return installer ?? offline("python3 -I -c "+quote(projectProgram)+" "+args.map(quote).join(" "),0)+" 2>&1";},
      seconds,stdin,load,terminal,lane:kind==="install"?undefined:lane,continuous:{id,holder,freeDailyUsd:config.freeDailyUsd,background:!!task},max:kind==="archive"?23000000:kind==='preview'?2000000:publishing||kind==="open"?512*1024:128*1024
    };
    effect=true;
    const ran=await runPrepared(pool,config,machines,account,id,cancel,prepared,live);
    code=ran.code;truncated=ran.truncated;
    output=ran.output;
    phase=ran.timedOut||ran.code===null||ran.lost?"unknown":ran.code===0?"done":"failed";
    if(kind==="archive" && phase==="done"){
      const data=output;
      output="";
      if(ran.truncated||!await live())invalid("Check archive and access");
      await (await import("./project-backups")).archive(ctx,project,id,data,live);
      output=id;
    }
    if(phase==="done" && lane && kind==="worktree") {
      await pool.query("INSERT INTO computer_projects(account_id,name,origin) VALUES($1,$2,$3)",[account,lane,origin]);
    }
    if(phase==="done" && (creating || kind==="restore")) {
      if(!await live()) invalid("Selection changed");
      await select(pool,account,kind==="restore"?name:project,{origin:kind==="create"?null:origin});
    }
    if(phase==="done" && publishing && origin) {
      if(ran.truncated) invalid("Reduce the size of the change");
      const selected=selectedFiles(ran.output,source);
      const data=review(origin,name,selected);
      if(kind==="review") output=data.hash+"\n"+data.preview;
      else {
        if(!await live() || !(await planOf(pool,account,config.grants)).plan.computer) invalid();
        const signal=AbortSignal.any([cancel.signal,AbortSignal.timeout(60000)]);
        const watcher=setInterval(()=>void live().then(ok=>{if(!ok) cancel.abort();},()=>cancel.abort()),750);
        try {output=await github(origin.repo,token,signal).publish(origin,name,selected,sha);}
        finally {clearInterval(watcher);}
      }
    }
    if(ran.truncated && !publishing) output+="\n[Output truncated]";
    if(phase==="unknown") output="Outcome unknown. Inspect files before retrying.\n"+output;
    if(kind==="preview" && !caller.direct && phase==="done")return {...ran,output:JSON.parse(output).dom};
    return {...ran,code:phase==="unknown"?null:code,output};
  } catch(e) {
    phase=effect?"unknown":"failed";
    output=phase==="unknown"?"Check the computer and remote branch before resubmitting.":"Request expired or unavailable.";
    if(e instanceof WorkspaceError) {
      if(e.reason!=="unknown" && code===null) phase="failed";
      output=e.message; throw e;
    }
    throw new WorkspaceError(503,"unknown",output);
  } finally {
    clearInterval(flush);clearInterval(heartbeat);
    if(cancel.signal.aborted && phase!=="done") output="Stopped. Verify partial effects before retrying.\n"+output;
    await finishProject(pool,account,id,holder,{phase,code,truncated,
      output:output.replaceAll("\0","").slice(0,kind==="preview"?2000000:512*1024)});
  }
}
