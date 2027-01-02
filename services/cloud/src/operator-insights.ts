// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { standing, planOf } from "./plans";
import type { Config } from "./config";

// Only enumerated event names. No client supplied labels, payloads, URLs, prompts or session IDs.
export const events = ["open","sign_in","chat","stop","upload","feedback","computer","job","approval","skill","file","plan","memory","workspace","conversation","additional","seen","profile","permission","provider","phone","emergency","share","news","sign_out","message_failed","message_saved"] as const;
type Activity=typeof events[number];
export async function recordActivity(db:Db,id:string,name:Activity,ok=true) {
  if(!events.includes(name))return;
  await db.query(`INSERT INTO operator_activity(account_id,day,kind,n,failures,last_at)
    VALUES($1,(now() AT TIME ZONE 'UTC')::date,$2,1,$3,now())
    ON CONFLICT(account_id,day,kind) DO UPDATE SET n=operator_activity.n+1,
      failures=operator_activity.failures+excluded.failures,last_at=greatest(operator_activity.last_at,excluded.last_at)`,[id,name,ok?0:1]);
}
export function eventFor(method:string,path:string):Activity|undefined {
  if(method==="GET"&&path==="/api/cloud/export")return "share";
  if(!["POST","PUT","PATCH","DELETE"].includes(method))return;
  if(path==="/api/lukas/notstopp")return "emergency";
  if(path.startsWith("/api/lukas/aktionen/chat/"))return "approval";
  if(path.startsWith("/api/cloud/phone-"))return "phone";
  if(path.startsWith("/api/cloud/keys/"))return "provider";
  if(path==="/api/cloud/permission")return "permission";
  if(path==="/api/cloud/profile"||path==="/api/cloud/meet/website")return "profile";
  if(path==="/api/cloud/sign-out")return "sign_out";
  if(path==="/api/media/export")return "share";
  if(path.startsWith("/api/cloud/news"))return "news";
  if(path.startsWith("/api/cloud/facts")||path==="/api/cloud/meet/memories")return "memory";
  if(path.startsWith("/api/cloud/temporary-plans")||path.startsWith("/api/cloud/invites"))return "plan";
  if(/^\/api\/anthropic\/conversations(\/\d+)?$/.test(path))return "conversation";
  if(path.endsWith("/add"))return "additional";
  if(path.endsWith("/seen"))return "seen";
  if(/^\/api\/anthropic\/conversations\/\d+\/messages$/.test(path))return "chat";
  if(path.endsWith("/feedback"))return "feedback";
  if(path.endsWith("/stop"))return "stop";
  if(path.endsWith("/frontier")||path.endsWith("/review"))return "approval";
  if(path.startsWith("/api/attachments/"))return method==="DELETE"?"file":"upload";
  if(path==="/api/cloud/computer"||path.startsWith("/api/cloud/computer/"))return "computer";
  if(path.startsWith("/api/cloud/workspace/"))return "workspace";
  if(path.startsWith("/api/cloud/jobs/"))return "job";
  if(path.startsWith("/api/cloud/files"))return "file";
  if(path.includes("/skill"))return "skill";
  if(path.includes("/memory"))return "memory";
  if(path==="/api/cloud/invite"||path==="/api/cloud/purchase")return "plan";
}
function serverBuild() {
  const sha=process.env.RAILWAY_GIT_COMMIT_SHA??"";
  return /^[a-f0-9]{7,64}$/i.test(sha)?sha.slice(0,12):"unknown";
}
export function validComparison(service:unknown,result:unknown) {
  return typeof service==="string" && ["ChatGPT","Claude","Gemini","Other"].includes(service)
    && typeof result==="string" && ["less","same","more","unsure"].includes(result);
}
// A retry must not turn a single opinion into multiple votes. The server decides the quota phase.
export async function saveComparison(pool:pg.Pool,config:Config,id:string,request:string,service:unknown,result:unknown) {
  if(!validComparison(service,result))return false;
  return inTransaction(pool,async t=>{
    if(!(await t.query("SELECT 1 FROM accounts WHERE id=$1 AND stopped_at IS NULL FOR NO KEY UPDATE",[id])).rowCount)return false;
    const plan=await planOf(t,id,config.grants);
    if(!plan.temporary && !(await t.query(`SELECT 1 FROM invites WHERE account_id=$1 AND redeemed_at IS NOT NULL
      AND revoked_at IS NULL AND ends_at>pool_now()`,[id])).rowCount)return false;
    const state=await standing(t,id,config.grants);
    await t.query(`INSERT INTO operator_comparisons(account_id,request_id,plan,build,quota_id,service,result,resets)
      VALUES($1,$2,$3,$4,$5,$6,$7,(SELECT count(*)::int FROM operator_resets WHERE quota_id=$5 AND account_id=$1))
      ON CONFLICT(account_id,request_id) DO NOTHING`,[id,request,state.plan.name,serverBuild(),state.quota??null,service,result]);
    return true;
  });
}
const since="(now() AT TIME ZONE 'UTC')::date - ($1::int - 1)";
const fromUTC="("+since+")::timestamp AT TIME ZONE 'UTC'";
const cost=`coalesce(sum(micros) FILTER(WHERE paid AND NOT held),0)::float8 AS booked,
 coalesce(sum(micros) FILTER(WHERE paid AND held),0)::float8 AS reserved,
 coalesce(sum(micros) FILTER(WHERE paid AND estimated AND NOT held),0)::float8 AS estimated,
 coalesce(sum(input::bigint+cached+output) FILTER(WHERE NOT held),0)::float8 AS tokens,
 count(*) FILTER(WHERE NOT held)::int AS bookings`;
export async function overview(db:Db,days:number,cursor?:string) {
  const values=[days];
  const [accounts,global,usage,models,activity,daily,comparisons]=await Promise.all([
    db.query(`SELECT a.id,a.created_at AS joined,a.stopped_at IS NOT NULL AS stopped,
      coalesce((SELECT i.subject FROM identities i WHERE i.account_id=a.id AND i.provider='email' LIMIT 1),
        nullif(a.email,''),(SELECT nullif(note,'') FROM invites WHERE account_id=a.id ORDER BY redeemed_at DESC LIMIT 1),left(a.id::text,8)) AS label,
      EXISTS(SELECT 1 FROM identities WHERE account_id=a.id AND provider='email') AS verified,
      (SELECT max(last_at) FROM operator_activity WHERE account_id=a.id AND kind='open') AS opened,
      (SELECT max(last_at) FROM operator_activity WHERE account_id=a.id AND kind='sign_in') AS login,
      (SELECT max(seen_at) FROM sessions WHERE account_id=a.id) AS seen,
      (SELECT count(*)::int FROM operator_resets WHERE account_id=a.id AND at>=${fromUTC}) AS resetcount,
      u.* FROM accounts a CROSS JOIN LATERAL (SELECT ${cost} FROM charges c
        WHERE c.account_id=a.id AND c.at>=${fromUTC}) u
      WHERE ($2::uuid IS NULL OR a.id>$2::uuid) ORDER BY a.id LIMIT 41`,[days,cursor??null]),
    db.query(`SELECT count(*)::int AS accounts,count(*) FILTER(WHERE created_at>=${fromUTC})::int AS joined,
      (SELECT count(*)::int FROM operator_resets WHERE at>=${fromUTC}) AS resetcount,
      (SELECT count(DISTINCT account_id)::int FROM operator_activity WHERE kind='open' AND day>=${since}) AS active,
      (SELECT count(DISTINCT account_id)::int FROM charges WHERE at>=${fromUTC} AND NOT held) AS consuming FROM accounts`,values),
    db.query(`SELECT ${cost} FROM charges WHERE at>=${fromUTC}`,values),
    db.query(`SELECT model AS label,${cost} FROM charges WHERE at>=${fromUTC} GROUP BY model ORDER BY booked DESC LIMIT 100`,values),
    db.query(`SELECT kind AS label,sum(n)::int AS count,sum(failures)::int AS failed FROM operator_activity
      WHERE day>=${since} GROUP BY kind ORDER BY count DESC`,values),
    db.query(`SELECT to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD') AS label,${cost} FROM charges
      WHERE at>=${fromUTC} GROUP BY 1 ORDER BY 1 DESC`,values),
    db.query(`WITH latest AS (
      SELECT DISTINCT ON (account_id,service,(resets>0)) service,(resets>0) AS extra,result
      FROM operator_comparisons WHERE at>=${fromUTC}
      ORDER BY account_id,service,(resets>0),at DESC,request_id DESC)
      SELECT service,extra,count(*) FILTER(WHERE result='less')::int AS less,
        count(*) FILTER(WHERE result='same')::int AS same,count(*) FILTER(WHERE result='more')::int AS more,
        count(*) FILTER(WHERE result='unsure')::int AS unsure
      FROM latest GROUP BY service,extra ORDER BY service,extra`,values)
  ]);
  return {comparisons:comparisons.rows,summary:{...global.rows[0],...usage.rows[0]},models:models.rows,activity:activity.rows,daily:daily.rows,
    people:accounts.rows.slice(0,40),next:accounts.rows.length>40?accounts.rows[39].id:null};
}
export async function detail(db:Db,config:Config,id:string,days:number) {
  if(!(await db.query("SELECT 1 FROM accounts WHERE id=$1",[id])).rowCount)return;
  const s=await standing(db,id,config.grants);
  const items=await db.query(`SELECT model AS label,${cost} FROM charges WHERE at>=${fromUTC} AND account_id=$2 GROUP BY 1 ORDER BY booked DESC`,[days,id]);
  const activity=await db.query(`SELECT kind AS label,sum(n)::int AS count,sum(failures)::int AS failed
    FROM operator_activity WHERE day>=${since} AND account_id=$2 GROUP BY 1 ORDER BY 2 DESC`,[days,id]);
  const tools=await db.query(`SELECT state AS label,count(*)::int AS count,count(*) FILTER(WHERE state='uncertain')::int AS failed
    FROM chat_actions WHERE created_at>=${fromUTC} AND account_id=$2 GROUP BY state ORDER BY 2 DESC`,[days,id]);
  const history=await db.query(`WITH resets AS (
      SELECT *,lead(through_id) OVER (PARTITION BY quota_id ORDER BY through_id) AS next_id
      FROM operator_resets WHERE account_id=$2)
    SELECT r.quota_id::text||'-'||r.through_id::text AS id,r.at,r.plan,r.build,r.period_end AS expiry,
      coalesce((SELECT i.subject FROM identities i WHERE i.account_id=r.actor AND i.provider='email' LIMIT 1),
        left(r.actor::text,8)) AS actor,r.remaining_before AS prior,r.remaining_after AS restored,
      r.searches_before AS searches,r.searches_after AS available,r.prior_tokens::float8 AS tokens,
      r.credited::float8 AS booked,r.sponsored,
      (SELECT coalesce(sum(c.micros),0)::float8 FROM charges c WHERE c.quota_id=r.quota_id
        AND c.account_id=r.account_id AND c.paid AND NOT c.held AND c.id>r.through_id
        AND (r.next_id IS NULL OR c.id<=r.next_id)) AS subsequent
    FROM resets r WHERE r.at>=${fromUTC} ORDER BY r.at DESC,r.through_id DESC`,[days,id]);
  const comparisons=await db.query(`SELECT request_id AS id,at,plan,service,result,resets,build
    FROM operator_comparisons WHERE account_id=$2 AND at>=${fromUTC} ORDER BY at DESC`,[days,id]);
  const quota=s.quota && (await db.query(`SELECT q.id::text, q.reset_through::text,
    EXISTS(SELECT FROM charges WHERE quota_id IN(q.id,q.before_id) AND held) AS pending,
    (SELECT max(c.id)::text FROM charges c JOIN quotas source ON source.id=c.quota_id
       WHERE c.quota_id IN(q.id,q.before_id) AND c.id>greatest(q.reset_through,source.reset_through)) AS used
    FROM quotas q WHERE q.id=$1 AND account_id=$2 AND ends_at>pool_now()`,[s.quota,id])).rows[0];
  return {history:history.rows,comparisons:comparisons.rows,plan:s.plan.name,remaining:s.month?.leftPercent,searches:s.searches?.left,
    resets:s.month?.resetsAt,models:items.rows,activity:activity.rows,actions:tools.rows,
    reset:quota && !quota.pending && quota.used ? quota.id+"-"+quota.reset_through+"-"+quota.used : undefined};
}
// Keep the billing ledger, earned credits, pool ceilings, subscription expiry and invitations intact.
// Compare-and-swap also makes double taps and stale screens harmless.
export async function resetQuota(pool:pg.Pool,config:Config,actor:string,id:string,version:string) {
  return inTransaction(pool,async t=>{
    await t.query("SELECT pg_advisory_xact_lock(726513912)");
    if(!(await t.query(`SELECT 1 FROM accounts a JOIN identities i ON i.account_id=a.id
      WHERE a.id=$1 AND a.stopped_at IS NULL AND i.provider='email' AND i.subject=ANY($2::text[]) FOR SHARE OF i`,[actor,[...config.owners]])).rowCount)return false;
    if(!(await t.query("SELECT 1 FROM accounts WHERE id=$1 AND stopped_at IS NULL FOR UPDATE",[id])).rowCount)return false;
    const state=await standing(t,id,config.grants), plan=await planOf(t,id,config.grants);
    if(!state.quota || !state.month || state.plan.name!==plan.plan.name)return false;
    const [q,last,seen]=version.split("-");
    if(q!==state.quota)return false;
    const row=(await t.query(`SELECT q.id,q.before_id FROM quotas q WHERE q.id=$1 AND q.account_id=$2
      AND q.reset_through=$3 AND q.ends_at>pool_now() FOR UPDATE`,[q,id,last])).rows[0];
    if(!row)return false;
    const {rows:[r]}=await t.query(`SELECT max(id)::text AS end_id,bool_or(held) AS pending,
      coalesce(sum(input::bigint+cached+output),0)::float8 AS tokens,
      coalesce(sum(micros) FILTER (WHERE paid),0)::float8 AS cost FROM charges
      WHERE quota_id=ANY($1::bigint[]) AND id>greatest($2::bigint,
        coalesce((SELECT reset_through FROM quotas WHERE id=charges.quota_id),0))`,[[q,row.before_id].filter(Boolean),last]);
    if(!r.end_id||r.end_id!==seen||r.pending)return false;
    if(plan.invited){
      await t.query("SELECT pg_advisory_xact_lock(726513902)");
      const {rows:[x]}=await t.query(`SELECT coalesce(sum(micros),0)::float8 +
        (SELECT coalesce(sum(credited),0) FROM operator_resets WHERE sponsored AND at>=now()-interval '31 days') AS used
        FROM invites WHERE CASE WHEN redeemed_at IS NULL THEN revoked_at IS NULL AND expires_at>now() ELSE redeemed_at>now()-interval '31 days' END`);
      if(Number(x.used)+r.cost>config.invitations.together)return false;
    }
    await t.query("UPDATE quotas SET reset_through=$2,warned=0 WHERE id=$1",[q,r.end_id]);
    const after=await standing(t,id,config.grants);
    if(!after.month || after.quota!==q || after.plan.name!==state.plan.name)throw Error("Quota changed during reset");
    await t.query(`INSERT INTO operator_resets(actor,account_id,quota_id,through_id,credited,sponsored,plan,build,
      remaining_before,remaining_after,searches_before,searches_after,prior_tokens,period_end,at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,clock_timestamp())`,
      [actor,id,q,r.end_id,r.cost,!!plan.invited,state.plan.name,serverBuild(),state.month.leftPercent,
        after.month.leftPercent,state.searches?.left,after.searches?.left,r.tokens,state.month.resetsAt]);
    return true;
  });
}
