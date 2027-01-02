// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type { Express, Request } from "express";
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { outcomes } from "./community";
import { budgetSummary, costBreakdown } from "./portfolio";
import { markPreview, productMetrics } from "./product-trials";
import { currentTrial, metrics } from "./workspace/experiments";

export const journeySchema = `
CREATE TABLE IF NOT EXISTS journey_sessions (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  started timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(),
  build int NOT NULL, consent int NOT NULL, replay boolean NOT NULL,
  closed boolean NOT NULL DEFAULT false, seq int NOT NULL DEFAULT 0, elapsed int NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS journey_time ON journey_sessions(started DESC,id);
CREATE INDEX IF NOT EXISTS journey_person ON journey_sessions(account_id,started DESC);
CREATE TABLE IF NOT EXISTS journey_events (
  session_id uuid NOT NULL REFERENCES journey_sessions ON DELETE CASCADE,
  seq int NOT NULL, ms int NOT NULL, screen text NOT NULL, kind text NOT NULL,
  x smallint, y smallint, boxes jsonb, PRIMARY KEY(session_id,seq));
CREATE TABLE IF NOT EXISTS journey_turns (
  request int PRIMARY KEY REFERENCES messages ON DELETE CASCADE,
  response int REFERENCES messages ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  at timestamptz NOT NULL, result text NOT NULL, model text NOT NULL, duration int NOT NULL,
  first_ms int, attempts int NOT NULL, switches int NOT NULL, tool_errors int NOT NULL,
  model_errors int NOT NULL, approx_usd float8, build text NOT NULL);
CREATE INDEX IF NOT EXISTS journey_turn_time ON journey_turns(at,account_id);
`;

export const screens = ["home","chat","goals","inbox","skills","memory","settings","lukas","web",
  "voice","plans","chats","tools","setup","private"];
const kinds = new Set(["open","screen","tick","end","background","layout","tap","suggestion",
  "reviewRequested","workflowOffered","workflowSaved","templateOpened","templateCopied","templateStarted",
  "plansLimit","plansAccount","plansUsage","plansTip","plansClosed","billingMonth","billingYear",
  "purchaseStarted","purchasePending","purchaseCancelled","purchaseCompleted","purchaseFailed",
  "started","firstText","answerSaved","stopRequested","leftWhileBusy","reconnecting","unconfirmed","failed",
  "uploadStarted","uploaded","uploadFailed","approvalFailed"]);
const uuid = (v:unknown): v is string => typeof v==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const integer = (v:unknown,max:number):v is number => typeof v==="number" && Number.isInteger(v) && v>=0 && v<=max;
const exact = (obj:unknown,keys:string[]):obj is Record<string,unknown> =>
  !!obj && typeof obj==="object" && !Array.isArray(obj) && Object.keys(obj).every(k=>keys.includes(k));
export type Sample = {ms:number; screen:string; kind:string; x?:number; y?:number; boxes?:number[][]};

// No arbitrary metadata. Geometry is quantized on device. Reject extra keys
// rather than accidentally accepting raw UI text from a future client.
export function validBatch(list:unknown,replay:boolean,previous:number):list is Sample[] {
  if(!Array.isArray(list)||!list.length||list.length>64)return false;
  for(const [i,e] of list.entries()){
    if(!exact(e,["ms","screen","kind","x","y","boxes"]) || !integer(e.ms,86_400_000) || e.ms<previous ||
       typeof e.screen!=="string" || !screens.includes(e.screen) || typeof e.kind!=="string" || !kinds.has(e.kind))return false;
    previous=e.ms;
    if((e.kind==="end"||e.kind==="background") && i!==list.length-1)return false;
    if(e.kind==="tap"||e.kind==="layout"){
      if(!replay || !["home","chat"].includes(e.screen))return false;
      if(e.kind==="tap"){
        if(!integer(e.x,11)||!integer(e.y,23)||e.boxes!==undefined)return false;
      } else if(e.x!==undefined||e.y!==undefined||!Array.isArray(e.boxes)||e.boxes.length>16||
        !e.boxes.every(b=>Array.isArray(b)&&b.length===5&&integer(b[0],5)&&b.slice(1).every(v=>integer(v,100))
          &&b[3]>0&&b[4]>0&&b[1]+b[3]<=100&&b[2]+b[4]<=100))return false;
    } else if(e.x!==undefined||e.y!==undefined||e.boxes!==undefined)return false;
  }
  return true;
}

export type RoutingSample = {attempts:number; errors:number; switches:number; previous?:string;
  preview?:boolean; first?:number; response?:number; stopped?:boolean; toolErrors?:number};
export function measuredRoute(s:RoutingSample|undefined,model:string,ok:boolean) {
  if(!s)return;
  s.attempts++;
  if(!ok)s.errors++;
  if(s.previous && s.previous!==model)s.switches++;
  s.previous=model;
}

// Non-billable operational counters. Link to the actual question and answer,
// not the latest message in a conversation that may already have moved on.
export async function finishTurn(db:Db,request:number,turn:{
  account:string; startedAt:Date; model?:string; micros:number; own?:unknown; sample?:RoutingSample
},failure?:string) {
  const s=turn.sample;
  if(!s)return;
  const model=turn.own?"own":(turn.model ?? s.previous ?? "unknown").slice(0,120);
  const result=failure ?? (s.stopped?"stopped":s.response?"saved":"unknown");
  const build=(process.env.RAILWAY_GIT_COMMIT_SHA??"").slice(0,12);
  await db.query(`INSERT INTO journey_turns(request,response,account_id,at,result,model,duration,
    first_ms,attempts,switches,tool_errors,model_errors,approx_usd,build)
    SELECT m.id,$2,c.account_id,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14 FROM messages m
    JOIN conversations c ON c.id=m.conversation_id WHERE m.id=$1 AND c.account_id=$3
    ON CONFLICT DO NOTHING`,[request,s.response??null,turn.account,turn.startedAt,result,model,
      Math.max(0,Date.now()-turn.startedAt.getTime()),s.first??null,s.attempts,s.switches,s.toolErrors??0,
      s.errors,turn.own?null:turn.micros/1e6,build]);
  if(s.preview)await markPreview(db,turn.account,request);
}

const root="/api/cloud/journeys";
const owner="/api/cloud/operator/journeys";
export function journeyRoutes(app:Express,pool:pg.Pool,who:(req:Request)=>string,days:(req:Request)=>number) {
  // Mounted after account authentication and the operator-only middleware.
  app.post(root,async(req,res)=>{
    const b:unknown=req.body;
    if(!exact(b,["consent","replay","build"])||b.consent!==1||typeof b.replay!=="boolean"||
       !integer(b.build,2147483647)){res.sendStatus(400);return}
    const id=randomUUID();
    await pool.query("INSERT INTO journey_sessions(id,account_id,build,consent,replay) VALUES($1,$2,$3,1,$4)",
      [id,who(req),b.build,b.replay]);
    res.status(201).json({id});
  });
  app.delete(root,async(req,res)=>{
    await pool.query("DELETE FROM journey_sessions WHERE account_id=$1",[who(req)]);
    res.status(204).end();
  });
  app.post(root+"/:id",async(req,res)=>{
    const {id}=req.params;
    const b:unknown=req.body;
    if(!uuid(id)||!exact(b,["offset","samples"])||!integer(b.offset,2147483500)){res.sendStatus(400);return}
    const {offset,samples}=b;
    const status=await inTransaction(pool,async db=>{
      const {rows:[s]}=await db.query(`SELECT seq,elapsed,replay,closed,
        extract(epoch FROM now()-started)*1000 wall FROM journey_sessions
        WHERE id=$1 AND account_id=$2 AND started>now()-interval '24 hours' FOR UPDATE`,[id,who(req)]);
      if(!s)return 404;
      if(!validBatch(samples,s.replay,0))return 400;
      if(offset<s.seq && offset+samples.length<=s.seq)return 204;
      if(s.closed||s.seq!==offset||samples[0].ms<s.elapsed)return 409;
      const last=samples[samples.length-1];
      if(last.ms>Number(s.wall)+30000)return 400;
      await db.query(`INSERT INTO journey_events(session_id,seq,ms,screen,kind,x,y,boxes)
        SELECT $1,$2::int+n::int,(v->>'ms')::int,v->>'screen',v->>'kind',
        (v->>'x')::int,(v->>'y')::int,v->'boxes' FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY t(v,n)`,
        [id,offset,JSON.stringify(samples)]);
      await db.query("UPDATE journey_sessions SET seq=$2,elapsed=$3,last_at=now(),closed=$4 WHERE id=$1",
        [id,offset+samples.length,last.ms,["end","background"].includes(last.kind)]);
      return 204;
    });
    if(status===204)res.status(204).end();else res.sendStatus(status);
  });

  app.get(owner+"/summary",async(req,res)=>{
    const result=await inTransaction(pool,async db=>{
      await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return report(db,days(req),who(req));
    });
    res.json(result);
  });
  app.get(owner+"/sessions",async(req,res)=>{
    const {account,before}=req.query;
    if((account!==undefined&&!uuid(account))||(before!==undefined&&!uuid(before))){res.sendStatus(400);return}
    const {rows}=await pool.query(`SELECT s.id,s.account_id AS person,s.started,s.build,s.replay,s.elapsed,s.closed,
      NOT s.closed AND s.last_at>now()-interval '45 seconds' AS live,
      (SELECT screen FROM journey_events e WHERE e.session_id=s.id ORDER BY seq DESC LIMIT 1) AS screen,
      (SELECT count(*)::int FROM operator_resets r WHERE r.account_id=s.account_id AND r.at BETWEEN s.started AND s.last_at) resets
      FROM journey_sessions s WHERE s.seq>0 AND s.started>now()-interval '30 days' AND s.started>=${since}
      AND ($2::uuid IS NULL OR s.account_id=$2)
      AND ($3::uuid IS NULL OR (s.started,s.id)<(SELECT started,id FROM journey_sessions WHERE id=$3))
      ORDER BY s.started DESC,s.id DESC LIMIT 41`,[days(req),account??null,before??null]);
    res.json({items:rows.slice(0,40),next:rows.length>40?rows[39].id:null});
  });
  app.get(owner+"/sessions/:id",async(req,res)=>{
    const n=Number(req.query.after??0);
    if(!uuid(req.params.id)||!integer(n,2147483647)){res.sendStatus(400);return}
    const {rows}=await pool.query(`SELECT e.seq,e.ms,e.kind,e.screen,e.x,e.y,e.boxes FROM journey_events e
      JOIN journey_sessions s ON s.id=e.session_id WHERE s.id=$1 AND s.started>now()-interval '30 days'
      AND e.seq>$2 ORDER BY e.seq LIMIT 501`,[req.params.id,n]);
    res.json({items:rows.slice(0,500),next:rows.length>500?rows[499].seq:null});
  });
}

const since="((now() AT TIME ZONE 'UTC')::date-($1::int-1))::timestamp AT TIME ZONE 'UTC'";

async function report(db:Db,days:number,account:string) {
  const events=`WITH e AS (
    SELECT j.*,s.account_id,s.started,s.build,s.replay,s.closed,s.last_at,
      lead(ms) OVER w AS until_ms,lag(screen) OVER w AS previous_screen,
      lead(screen) OVER w AS next_screen
    FROM journey_sessions s JOIN journey_events j ON j.session_id=s.id
    WHERE s.started>=${since} AND s.started>now()-interval '30 days'
    WINDOW w AS (PARTITION BY session_id ORDER BY j.seq)
  )`;
  const total=(await db.query(events+`, sessions AS (
    SELECT session_id,account_id,max(ms) elapsed,
      bool_or(replay) replay,bool_or(closed) closed,max(last_at) last_at,
      min(seq) FILTER(WHERE kind='started') first_request,
      max(seq) FILTER(WHERE kind='answerSaved') last_answer,
      bool_or(kind='leftWhileBusy') left_busy,bool_or(kind='stopRequested') stopped,
      bool_or(kind IN ('failed','uploadFailed','approvalFailed')) failed
    FROM e GROUP BY session_id,account_id)
    SELECT count(*)::int sessions,count(DISTINCT account_id)::int people,
      count(*) FILTER(WHERE replay)::int replays,
      count(*) FILTER(WHERE NOT closed AND last_at>now()-interval '45 seconds')::int live,
      count(*) FILTER(WHERE first_request IS NOT NULL)::int asked,
      count(*) FILTER(WHERE first_request<last_answer)::int answered,
      count(*) FILTER(WHERE left_busy)::int AS "leftBusy",
      count(*) FILTER(WHERE stopped)::int stopped,count(*) FILTER(WHERE failed)::int failed,
      count(*) FILTER(WHERE NOT closed AND last_at<=now()-interval '45 seconds')::int incomplete,
      coalesce(avg(elapsed),0)::float8 AS duration FROM sessions`,[days])).rows[0];
  const rows=async(sql:string)=>(await db.query(events+sql,[days])).rows;
  const screens=await rows(` SELECT screen,count(DISTINCT session_id)::int sessions,
    count(*) FILTER(WHERE screen IS DISTINCT FROM previous_screen)::int visits,
    count(*) FILTER(WHERE until_ms IS NULL AND kind='background')::int exits,
    count(*) FILTER(WHERE until_ms IS NULL AND NOT closed AND last_at>now()-interval '45 seconds')::int live,
    coalesce(sum(least(until_ms-ms,30000)) FILTER(WHERE until_ms IS NOT NULL),0)::float8 AS duration
    FROM e GROUP BY screen ORDER BY duration DESC`);
  const paths=await rows(` SELECT screen AS source,next_screen AS destination,count(*)::int n
    FROM e WHERE next_screen<>screen GROUP BY 1,2 ORDER BY n DESC LIMIT 20`);
  const actions=await rows(` SELECT kind AS label,count(*)::int n,count(DISTINCT account_id)::int people
    FROM e WHERE kind NOT IN ('tick','layout','tap','screen') GROUP BY 1 ORDER BY n DESC`);
  const heat=await rows(` SELECT screen,x,y,count(*)::int n FROM e WHERE kind='tap' AND replay
    GROUP BY screen,x,y ORDER BY n DESC`);
  // Attribute at most one first departure per request, with no guess about
  // whether the cloud later finished. Only waiting time observed on this device.
  const waits=await rows(`, ordered AS (
    SELECT *,sum((kind='started')::int) OVER(PARTITION BY session_id ORDER BY seq) attempt FROM e
  ), spans AS (
    SELECT session_id,attempt,min(ms) FILTER(WHERE kind='started') begin_ms,
      min(ms) FILTER(WHERE kind IN ('leftWhileBusy','background','stopRequested','answerSaved','failed','unconfirmed','end')) finish_ms,
      (array_agg(kind ORDER BY seq) FILTER(WHERE kind IN ('leftWhileBusy','background','stopRequested','answerSaved','failed','unconfirmed','end')))[1] action
    FROM ordered WHERE attempt>0 GROUP BY session_id,attempt)
    SELECT CASE WHEN finish_ms IS NULL THEN -1 WHEN finish_ms-begin_ms<2000 THEN 0
      WHEN finish_ms-begin_ms<8000 THEN 2 WHEN finish_ms-begin_ms<30000 THEN 8 ELSE 30 END AS bucket,
      count(*)::int n,count(*) FILTER(WHERE action='leftWhileBusy')::int AS departed,
      count(*) FILTER(WHERE action='background')::int AS background,
      count(*) FILTER(WHERE action='stopRequested')::int AS stopped,
      count(*) FILTER(WHERE action='answerSaved')::int AS saved,
      count(*) FILTER(WHERE action='failed')::int AS failed FROM spans GROUP BY 1 ORDER BY 1`);
  const versions=await rows(` SELECT build,count(DISTINCT session_id)::int sessions,
    count(DISTINCT session_id) FILTER(WHERE kind='failed')::int failed,
    count(DISTINCT session_id) FILTER(WHERE kind='answerSaved')::int answered
    FROM e GROUP BY build ORDER BY build DESC`);
  const quality=(await db.query(`WITH t AS (
    SELECT j.*,m.rating,EXISTS(SELECT 1 FROM operator_resets r WHERE r.account_id=j.account_id
      AND r.at<=j.at AND r.period_end>j.at) extra
    FROM journey_turns j LEFT JOIN messages m ON m.id=j.response WHERE j.at>=${since})
    SELECT CASE WHEN grouping(model)=0 THEN 'model' WHEN grouping(extra)=0 THEN 'reset'
      WHEN grouping(build)=0 THEN 'version' ELSE 'all' END AS dimension,
      CASE WHEN grouping(model)=0 THEN model WHEN grouping(extra)=0 THEN extra::text
      WHEN grouping(build)=0 THEN build ELSE 'all' END AS label,count(*)::int requests,
      count(*) FILTER(WHERE result='saved')::int saved,count(*) FILTER(WHERE result='failed')::int failed,
      count(*) FILTER(WHERE result='limit')::int limited,count(*) FILTER(WHERE result='stopped')::int stopped,
      count(*) FILTER(WHERE result='saved' AND rating IS TRUE)::int positive,
      count(*) FILTER(WHERE result='saved' AND rating IS FALSE)::int negative,
      coalesce(sum(attempts),0)::int attempts,coalesce(sum(switches),0)::int switches,
      coalesce(sum(tool_errors),0)::int AS "toolErrors",coalesce(sum(model_errors),0)::int AS "modelErrors",
      percentile_cont(0.5) WITHIN GROUP (ORDER BY first_ms) AS "firstMs",
      percentile_cont(0.9) WITHIN GROUP (ORDER BY duration) AS "p90",
      sum(approx_usd) AS "approxUSD",sum(approx_usd)/nullif(count(approx_usd) FILTER(WHERE result='saved'),0) AS "perSaved"
    FROM t GROUP BY GROUPING SETS((),(model),(extra),(build)) ORDER BY requests DESC`,[days])).rows;
  const active=(await db.query(`WITH people AS (
    SELECT c.account_id,max(m.created_at) AS latest FROM conversations c JOIN messages m ON c.id=m.conversation_id
    WHERE m.interactive AND m.role='user' AND m.created_at>=now()-interval '30 days' GROUP BY c.account_id)
    SELECT count(*) FILTER(WHERE latest>=now()-interval '24 hours')::int AS daily,
      count(*) FILTER(WHERE latest>=now()-interval '7 days')::int AS weekly,count(*)::int AS monthly FROM people`)).rows[0];
  // One observation per registered account, using only the first 24 h
  // as features. Never train on outcomes from the return window.
  const patterns=(await db.query(`WITH observations AS (
    SELECT j.account_id,
      bool_or(j.result='saved')::int AS solved,
      bool_or(j.result IN ('failed','limit','stopped'))::int AS friction,
      bool_or(j.first_ms>=8000 OR (j.first_ms IS NULL AND j.duration>=8000))::int AS slow,
      bool_or(j.switches>0)::int AS switched, bool_or(j.tool_errors>0)::int AS tools,
      bool_or(j.result='saved' AND j.at<a.created_at+interval '10 minutes')::int AS quick,
      (count(*)>=2)::int AS second,
      EXISTS(SELECT FROM conversations c JOIN messages m ON m.conversation_id=c.id
        WHERE c.account_id=j.account_id AND m.role='user' AND m.interactive
        AND m.created_at>=a.created_at+interval '7 days' AND m.created_at<a.created_at+interval '8 days')::int AS returned
    FROM journey_turns j JOIN accounts a ON a.id=j.account_id
    WHERE a.created_at>=${since} AND a.created_at<=now()-interval '8 days'
      AND j.at>=a.created_at AND j.at<a.created_at+interval '1 day'
      AND EXISTS(SELECT FROM identities i WHERE i.account_id=a.id)
    GROUP BY j.account_id,a.created_at)
    SELECT ARRAY[solved,friction,slow,switched,tools,quick,second] AS features,
      count(*)::int AS n,sum(returned)::int AS back
    FROM observations GROUP BY 1`,[days])).rows;
  const pool=await budgetSummary(db,account);
  return {total,screens,paths,actions,heat,waits,versions,quality,active,patterns,
    cohort:await outcomes(db),pool,costs:await costBreakdown(db),
    product:await productMetrics(db,pool),trial:currentTrial(),experiments:await metrics(db)};
}
