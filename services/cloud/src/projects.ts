// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
import { bounded, github, review, validRepo, validRef, type Origin } from "./project-git";

type Context={pool:pg.Pool; config:Config; machines:Computers; web:Outside; account:string};
type Selection={name:string;selection:string;origin:Origin|null};
export const projectActions=["terminal","open","edit","setup","install","download","changes","snapshot","snapshots","review"];
const manual=["create","checkout","interactive","restore","publish"];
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
    "SELECT id,project,kind,CASE WHEN phase IN ('active','authorized','waiting','stopping') AND created<now()-interval '21 minutes' THEN 'unknown' ELSE phase END AS phase,code,proposal FROM project_runs WHERE account_id=$1 AND created>now()-interval '24 hours' ORDER BY created DESC LIMIT 30",[account]);
  return {projects,runs};
}
export async function control(pool:pg.Pool,account:string,b:Record<string,unknown>,session:string) {
  const {action,id,value}=b;
  if(action==="select" && (value==="" || projectName(value))) return select(pool,account,value);
  if(!uuid(id)) invalid();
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
    const changed=await pool.query("UPDATE project_runs SET phase='authorized' WHERE account_id=$1 AND id=$2 AND phase='waiting' AND created>now()-interval '120 seconds' AND proposal->>'detail'=$3",[...ids,value]);
    if(!changed.rowCount) invalid("Approval expired");
  } else invalid();
}

export async function projectRun(ctx:Context, b:Record<string,unknown>, cancel:AbortController,
  caller:{direct:true;token:string;live:()=>Promise<boolean>;accepted:()=>void}|{direct:false;live:()=>Promise<boolean>;turn?:string;accepted?:()=>void}) {
  const {pool,account,config,machines,web}=ctx;
  const {kind,requestID:id,project,source="",name="",sha=""}=b;
  if(!projectName(project)||!uuid(id)||typeof kind!=="string"||
     !(projectActions.includes(kind)||caller.direct && manual.includes(kind))||
     typeof source!=="string"||source.includes("\0")||Buffer.byteLength(source)>262144||
     typeof name!=="string"||name.length>512||name.includes("\0")||typeof sha!=="string"||
     (sha!==""&&!/^[a-f0-9]{64}$/.test(sha))||
     Object.keys(b).some(k=>!["kind","requestID","project","source","name","sha"].includes(k))) invalid();
  const creating=kind==="checkout"||kind==="create";
  const current=await selection(pool,account);
  if(!creating && current?.name!==project) invalid("Select this project first");
  if(creating && (await pool.query("SELECT 1 FROM computer_projects WHERE account_id=$1 AND name=$2",[account,project])).rowCount)
    invalid("Choose a new project");
  const token=caller.direct ? caller.token : "";
  let origin=current?.origin??null;
  const publishing=kind==="review"||kind==="publish";
  const seconds=kind==="terminal"||kind==="interactive"?600:240;
  const mode=publishing?"export":kind;
  const args=[mode,project,id];
  let stdin:Buffer|undefined, approval="", installer:string|undefined;
  let load:((signal:AbortSignal)=>Promise<Buffer>)|undefined;
  if(kind==="terminal") {
    if(!source.trim() || Buffer.byteLength(source)>60000) invalid();
    stdin=Buffer.from(source);
  } else if(kind==="install") {
    const names=source.trim().split(/\s+/);
    if(!isSource(name)||names.length>150) invalid("Choose up to 150 named packages");
    const groups:string[]=[];
    for(let i=0;i<names.length;i+=15) {
      const command=install(name,names.slice(i,i+15),project);
      if(!command) invalid("Use package names without URLs or options");
      groups.push("("+command+")");
    }
    installer=groups.join(" && ");
    approval=name+" · "+names.join(" ");
  } else if(kind==="download") {
    let url:URL;
    try {url=new URL(source);} catch {invalid();}
    if(!available("computer_download")||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name+source)||url.protocol!=="https:"||url.username||url.password||url.hash||source.length>1024||!name) invalid();
    approval=url.href+" → "+name;
    load=async signal=>Buffer.from(JSON.stringify({name,source:(await bounded(await web.open(url.href,signal),8_000_000)).toString("base64")}));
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
  const waiting=!!approval && !caller.direct;
  const inserted=await pool.query("INSERT INTO project_runs(account_id,id,project,kind,phase,proposal,turn_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
    [...ids,project,kind,waiting?"waiting":"active",waiting?{detail:approval}:null,caller.direct?null:caller.turn??null]);
  if(!inserted.rowCount) throw new WorkspaceError(409,"duplicate","Check the previous run");
  caller.accepted?.();
  const live=async()=>{
    if(cancel.signal.aborted || !await caller.live() || !await allowed(pool,config,account)) return false;
    const active=await pool.query("SELECT 1 FROM project_runs r JOIN accounts a ON a.id=r.account_id WHERE account_id=$1 AND r.id=$2 AND phase IN ('waiting','authorized','active') AND a.stopped_at IS NULL AND a.guest_left IS NULL",ids);
    return !!active.rowCount && (await selection(pool,account))?.selection===current?.selection;
  };
  let tail="",dirty=false,flushing=false;
  const flush=setInterval(async()=>{
    if(!dirty||flushing) return;
    flushing=true;dirty=false;
    try {await pool.query("UPDATE project_runs SET output=$3 WHERE account_id=$1 AND id=$2 AND phase='active'",[...ids,tail]);}
    catch {cancel.abort();} finally {flushing=false;}
  },750);
  const terminal=kind==="terminal"||kind==="interactive" ? {
    output:(chunk:string)=>{tail=(tail+chunk.replaceAll("\0","")).slice(-32768);dirty=true;},
    input:kind!=="interactive"?undefined:async()=>{
      const v=await pool.query<{input:string}>("WITH old AS (SELECT input FROM project_runs WHERE account_id=$1 AND id=$2 AND phase='active' AND input<>'' FOR UPDATE) UPDATE project_runs r SET input='' FROM old WHERE r.account_id=$1 AND r.id=$2 RETURNING old.input",ids);
      return v.rows[0]?.input??"";
    }
  }:undefined;
  let truncated=false,effect=false,phase="failed",output="",code:number|null=null;
  try {
    if(waiting) {
      const end=Date.now()+120000;
      for(;;) {
        if(Date.now()>end || !await live()) invalid("Approval expired or denied");
        if((await pool.query("UPDATE project_runs SET phase='active' WHERE account_id=$1 AND id=$2 AND phase='authorized'",ids)).rowCount) break;
        await pause(1000,undefined,{signal:cancel.signal});
      }
    }
    const prepared={
      get command(){return installer ?? offline("python3 -I -c "+quote(projectProgram)+" "+args.map(quote).join(" "),seconds)+" 2>&1";},
      seconds,stdin,load,terminal,max:publishing||kind==="open"?512*1024:128*1024
    };
    effect=true;
    const ran=await runPrepared(pool,config,machines,account,id,cancel,prepared,live);
    code=ran.code;truncated=ran.truncated;
    output=ran.output;
    phase=ran.timedOut||ran.code===null||ran.lost?"unknown":ran.code===0?"done":"failed";
    if(phase==="done" && (creating || kind==="restore")) {
      if(!await live()) invalid("Selection changed");
      await select(pool,account,kind==="restore"?name:project,{origin:kind==="create"?null:origin});
    }
    if(phase==="done" && publishing && origin) {
      if(ran.truncated) invalid("Reduce the size of the change");
      const data=review(origin,name,ran.output);
      if(kind==="review") output=data.hash+"\n"+data.preview;
      else {
        if(!await live() || !(await planOf(pool,account,config.grants)).plan.computer) invalid();
        const signal=AbortSignal.any([cancel.signal,AbortSignal.timeout(60000)]);
        const watcher=setInterval(()=>void live().then(ok=>{if(!ok) cancel.abort();},()=>cancel.abort()),750);
        try {output=await github(origin.repo,token,signal).publish(origin,name,ran.output,sha);}
        finally {clearInterval(watcher);}
      }
    }
    if(ran.truncated && !publishing) output+="\n[Output truncated]";
    if(phase==="unknown") output="Outcome unknown. Inspect files before retrying.\n"+output;
    return {...ran,code:phase==="unknown"?null:code,output};
  } catch(e) {
    phase=effect?"unknown":"failed";
    output=phase==="unknown"?"Check the computer and remote branch before resubmitting.":"Request expired or unavailable.";
    if(e instanceof WorkspaceError) {
      if(e.reason!=="unknown") phase="failed";
      output=e.message; throw e;
    }
    throw new WorkspaceError(503,"unknown",output);
  } finally {
    clearInterval(flush);
    if(cancel.signal.aborted && phase!=="done") output="Stopped. Verify partial effects before retrying.\n"+output;
    await pool.query("UPDATE project_runs SET phase=$3,output=$4,code=$5,truncated=$6,input='',proposal=NULL WHERE account_id=$1 AND id=$2",
      [...ids,phase,output.replaceAll("\0","").slice(0,512*1024),code,truncated]);
  }
}
