import {randomUUID,randomBytes,createCipheriv,createDecipheriv} from "node:crypto";
import {allowed} from "./sources.mjs";

// A Slack response URL is a short-lived bearer credential. Bind it to one job.
function cipher(id,iv,encrypt){
 const key=Buffer.from(process.env.ENTERPRISE_QUEUE_KEY??"","base64");
 if(key.length!==32)throw Error("Queue key required");
 const c=(encrypt?createCipheriv:createDecipheriv)("aes-256-gcm",key,iv);
 c.setAAD(Buffer.from(id));
 return c;
}
function seal(id,url){
 const iv=randomBytes(12),c=cipher(id,iv,true);
 return Buffer.concat([iv,c.update(url),c.final(),c.getAuthTag()]).toString("base64");
}
function open(id,encoded){
 const b=Buffer.from(encoded,"base64"),c=cipher(id,b.subarray(0,12),false);
 c.setAuthTag(b.subarray(-16));
 return Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString();
}
export function queue({q,transaction,run,policy,getUser,workspace,models}){
 async function add(user,{agent,query,due,deadline,priority=0,dependency,model="auto"},slack){
  if(!allowed(user,agent)||typeof query!=="string"||!query.trim()||query.length>2000||
    !Number.isInteger(priority)||priority<0||priority>3||!(model==="auto"||models.includes(model)))throw Error("Invalid task");
  const id=randomUUID();
  return transaction(async c=>{
   const {rows:[{version}]}=await c.query("SELECT version FROM enterprise_policy WHERE id=1 FOR SHARE");
   await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[user.id]);
   if(slack&&!(await c.query("INSERT INTO enterprise_slack_receipts(signature) VALUES($1) ON CONFLICT DO NOTHING",[slack.signature])).rowCount)return null;
   const pending=await c.query("SELECT FROM enterprise_jobs WHERE user_id=$1 AND state IN ('queued','paused','running') LIMIT 100",[user.id]);
   if(pending.rowCount>=100)throw Error("Queue full");
   if(dependency&&!(await c.query("SELECT FROM enterprise_jobs WHERE user_id=$1 AND id=$2",[user.id,dependency])).rowCount)throw Error("Invalid dependency");
   await c.query(`INSERT INTO enterprise_jobs(id,user_id,agent,query,channel,version,model,due,deadline,priority,dependency,state,callback)
     VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8,now()),$9,$10,$11,'queued',$12)`,
     [id,user.id,agent,query,slack?"slack":"scheduler",version,model,due,deadline,priority,dependency||null,slack?seal(id,slack.url):null]);
   return id;
  });
 }
 async function control(user,{id,action}){
  const next={pause:"paused",resume:"queued",cancel:"canceled"};
  if(!Object.hasOwn(next,action))throw Error("Unknown action");
  const from=action==="pause"?["queued"]:action==="resume"?["paused"]:["queued","running","paused"];
  return (await q("UPDATE enterprise_jobs SET state=$3,callback=CASE WHEN $3='canceled' THEN null ELSE callback END WHERE id=$1 AND user_id=$2 AND state=ANY($4) RETURNING id",[id,user.id,next[action],from])).rowCount;
 }
 async function tick(){
  if(!await workspace())return;
  // Never replay potentially billed work or an ambiguous external delivery.
  await q("UPDATE enterprise_jobs SET state='uncertain',callback=null WHERE state='running' AND lease<=now()");
  await q("UPDATE enterprise_jobs SET state='failed',callback=null WHERE state IN ('queued','paused') AND deadline<=now()");
  await q("UPDATE enterprise_jobs j SET state='blocked' FROM enterprise_jobs d WHERE j.state='queued' AND j.dependency=d.id AND d.state IN ('failed','uncertain','blocked','canceled')");
  const {rows:[job]}=await q(`UPDATE enterprise_jobs SET state='running',lease=now()+interval '60 seconds'
   WHERE id=(SELECT j.id FROM enterprise_jobs j WHERE j.state='queued' AND j.due<=now() AND
    (j.dependency IS NULL OR EXISTS(SELECT FROM enterprise_jobs d WHERE d.id=j.dependency AND d.state='completed'))
    ORDER BY priority DESC,deadline NULLS LAST,due,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
  if(!job)return;
  const timer=setInterval(()=>q("UPDATE enterprise_jobs SET lease=now()+interval '60 seconds' WHERE id=$1 AND state='running' AND lease>now()",[job.id]).catch(()=>{}),15000);
  try{
   const user=await getUser(job.user_id);
   const answer=await run(user,job.agent,job.query,job.model,job.channel,job);
   if(!allowed(await getUser(job.user_id),job.agent)||await policy()!==job.version||!await workspace())throw Error("Revoked");
   if(job.callback){
    if(!(await q("SELECT FROM enterprise_jobs WHERE id=$1 AND state='running' AND lease>now() AND deadline>now()",[job.id])).rowCount)throw Error("Expired");
    const text=String(answer.error??answer.answer).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").slice(0,2900);
    const res=await fetch(open(job.id,job.callback),{method:"POST",redirect:"error",headers:{"content-type":"application/json"},body:JSON.stringify({response_type:"ephemeral",text,mrkdwn:false,unfurl_links:false,unfurl_media:false}),signal:AbortSignal.timeout(8000)});
    if(!res.ok)throw Error("Callback failed");
   }
   await q("UPDATE enterprise_jobs SET state=$2,result=$3,callback=null WHERE id=$1 AND state='running' AND lease>now() AND version=(SELECT version FROM enterprise_policy WHERE id=1)",[job.id,answer.error?"failed":"completed",answer.error??answer.answer]);
  }catch{
   await q("UPDATE enterprise_jobs SET state='uncertain',callback=null WHERE id=$1 AND state='running'",[job.id]);
  }finally{clearInterval(timer)}
 }
 let busy=false;
 async function wake(){
  if(busy)return;
  busy=true;
  try{await tick()}catch{console.error("Queue check failed")}finally{busy=false}
 }
 setInterval(wake,10000).unref();
 return {add,control,wake};
}
