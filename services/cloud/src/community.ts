// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Express, Request } from "express";
import { inTransaction, type Db } from "./db";
import { summarizeLedger } from "./cost-ledger";
import { modalCompute } from "./modal";
import { videoCosts } from "./video-costs";
import { operatorComputers } from "./computer-budget";
import { budgetSummary, costBreakdown, rewardCount } from "./portfolio";

const uuid = (x:unknown): x is string =>
  typeof x==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const path="/api/cloud/learned";
export const visible = `(s.scope='link' OR (s.scope='public' AND s.approved))
 AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=s.account_id)
 AND NOT EXISTS(SELECT FROM skill_blocks WHERE viewer=$2 AND creator=s.account_id)
 AND NOT EXISTS(SELECT FROM skill_reports WHERE reporter=$2 AND token=s.token)`;

// Derive outcomes from data already held. No device ID, events SDK, conversation
// text, client purchase assertion or per-customer activity feed.
async function outcomes(db:Db) {
  const {rows:[result]} = await db.query(`
    WITH cohort AS (
      SELECT a.id,a.created_at FROM accounts a
      WHERE a.created_at>=greatest(now()-interval '90 days',(SELECT since FROM measurement_start)) AND EXISTS
        (SELECT FROM identities i WHERE i.account_id=a.id)
    ), activity AS (
      SELECT a.id,floor(extract(epoch FROM m.created_at-a.created_at)/86400)::int AS day_no
      FROM cohort a JOIN conversations c ON c.account_id=a.id JOIN messages m ON m.conversation_id=c.id
      WHERE m.role='user' AND m.interactive AND m.created_at<a.created_at+interval '31 days' GROUP BY 1,2
    ), usage_days AS (
      SELECT id,bool_or(day_no=0) started,bool_or(day_no=1) d1,bool_or(day_no=7) d7,
      bool_or(day_no=30) d30 FROM activity GROUP BY id
    ), customers AS (
      SELECT account_id,min(first_paid_at) paid FROM purchases
      WHERE environment='Production' AND revoked_at IS NULL GROUP BY account_id
    )
    SELECT count(*)::int AS accounts,
      count(*) FILTER(WHERE started AND created_at<=now()-interval '2 days')::int AS n1,
      count(*) FILTER(WHERE started AND d1 AND created_at<=now()-interval '2 days')::int AS d1,
      count(*) FILTER(WHERE started AND created_at<=now()-interval '8 days')::int AS n7,
      count(*) FILTER(WHERE started AND d7 AND created_at<=now()-interval '8 days')::int AS d7,
      count(*) FILTER(WHERE started AND created_at<=now()-interval '31 days')::int AS n30,
      count(*) FILTER(WHERE started AND d30 AND created_at<=now()-interval '31 days')::int AS d30,
      count(*) FILTER(WHERE created_at<=now()-interval '30 days')::int AS eligible,
      count(*) FILTER(WHERE created_at<=now()-interval '30 days'
        AND paid>=created_at AND paid<created_at+interval '30 days')::int AS converted
      FROM cohort LEFT JOIN usage_days USING(id) LEFT JOIN customers ON account_id=cohort.id`);
  return result;
}

export function communityRoutes(app:Express,pool:pg.Pool,who:(req:Request)=>string,
  owner:(a:string)=>Promise<boolean>) {
  // All routes are mounted AFTER the shared authentication, membership and rate limit.
  app.get(path+"/history/:id",async(req,res)=>{
    if (!uuid(req.params.id)) {res.sendStatus(400);return}
    const {rows}=await pool.query(`SELECT h.revision,h.snapshot->'items' steps,h.saved_at AS "savedAt"
      FROM skill_history h JOIN learned_skills s ON s.id=h.skill
      WHERE s.account_id=$1 AND s.id=$2 ORDER BY h.revision DESC`,[who(req),req.params.id]);
    res.json(rows);
  });
  app.post(path+"/history/:id",async(req,res)=>{
    const {action,revision}=req.body??{};
    if (!uuid(req.params.id) || !["restore-private","enable-evolution","disable-evolution"].includes(action)) {
      res.sendStatus(400);return;
    }
    const a=who(req), id=req.params.id;
    if (action==="restore-private") {
      const n=Number(revision);
      if(!Number.isSafeInteger(n)||n<1||n>2147483647){res.sendStatus(400);return}
      const r=await pool.query(`UPDATE learned_skills s SET id=$4,
        items=ARRAY(SELECT jsonb_array_elements_text(h.snapshot->'items')),
        keywords=ARRAY(SELECT jsonb_array_elements_text(h.snapshot->'keywords')),
        trace=ARRAY(SELECT jsonb_array_elements_text(h.snapshot->'trace')),
        shared_title=h.snapshot->>'shared_title',
        shared_items=ARRAY(SELECT jsonb_array_elements_text(h.snapshot->'shared_items')),
        note=h.snapshot->>'note',saved_at=now(),source=NULL,evolve=false,scope='private',token=NULL
        FROM skill_history h WHERE s.id=h.skill AND s.account_id=$1 AND s.id=$2 AND h.revision=$3 AND NOT s.imported`,
        [a,id,n,randomUUID()]);
      res.sendStatus(r.rowCount?204:409);
    } else {
      const r=await pool.query(`UPDATE learned_skills SET evolve=$3 WHERE account_id=$1 AND id=$2
        AND NOT imported AND scope='private'`,[a,id,action==="enable-evolution"]);
      res.sendStatus(r.rowCount?204:409);
    }
  });

  app.get(path+"/recommend",async(req,res)=>{
    const a=who(req);
    const {rows:[row]}=await pool.query(`SELECT code,expires_at AS "expiresAt" FROM referral_codes
      WHERE owner_id=$1 AND expires_at>now()`,[a]);
    const accepted=await pool.query("SELECT FROM recommendations WHERE newcomer=$1",[a]);
    res.json({...row,accepted:!!accepted.rowCount,active:await rewardCount(pool,a)});
  });
  app.post(path+"/recommend",async(req,res)=>{
    const a=who(req),{action,code}=req.body??{};
    if(action==="issue") {
      await pool.query(`INSERT INTO referral_codes(owner_id,code,expires_at) VALUES($1,$2,now()+interval '30 days')
        ON CONFLICT(owner_id) DO UPDATE SET code=excluded.code,expires_at=excluded.expires_at`,[a,randomUUID()]);
      res.sendStatus(204);return;
    }
    if(action==="revoke"){
      await pool.query("DELETE FROM referral_codes WHERE owner_id=$1",[a]);res.sendStatus(204);return;
    }
    if(action!=="accept"||!uuid(code)){res.sendStatus(400);return}
    const added=await inTransaction(pool,async db=>{
      const c=(await db.query(`SELECT owner_id FROM referral_codes WHERE code=$1 AND expires_at>now()
        AND owner_id<>$2 FOR UPDATE`,[code,a])).rows[0];
      if(!c) return false;
      const r=await db.query(`INSERT INTO recommendations(newcomer,inviter)
        SELECT a.id,b.id FROM accounts a,accounts b WHERE a.id=$1 AND b.id=$2 AND b.created_at<a.created_at
        AND a.created_at>now()-interval '7 days' AND a.stopped_at IS NULL AND b.stopped_at IS NULL
        AND NOT EXISTS(SELECT FROM purchases WHERE account_id=a.id AND environment='Production')
        AND (SELECT count(*) FROM recommendations WHERE inviter=b.id AND accepted_at>now()-interval '30 days')<20
        ON CONFLICT DO NOTHING`,[a,c.owner_id]);
      if (!r.rowCount) return false;
      // Consume the locked code in the same transaction. An ineligible caller
      // must not burn it, and another claimant must never see it after commit.
      await db.query("DELETE FROM referral_codes WHERE owner_id=$1 AND code=$2",[c.owner_id,code]);
      return true;
    });
    res.sendStatus(added?204:409);
  });

  app.post(path+"/feedback/:token",async(req,res)=>{
    const a=who(req),token=req.params.token,{action}=req.body??{};
    if(!uuid(token)||!["spam","privacy","unsafe","block"].includes(action)){res.sendStatus(400);return}
    const result=await pool.query(action==="block" ?
      `INSERT INTO skill_blocks(viewer,creator) SELECT $1,account_id FROM learned_skills
      WHERE token=$2 AND account_id<>$1 AND (scope='link' OR (scope='public' AND approved)) ON CONFLICT DO NOTHING` :
      `INSERT INTO skill_reports(reporter,token,reason) SELECT $1,token,$3 FROM learned_skills
      WHERE token=$2 AND account_id<>$1 AND (scope='link' OR (scope='public' AND approved)) ON CONFLICT DO NOTHING`,
      action==="block"?[a,token]:[a,token,action]);
    res.sendStatus(result.rowCount?204:409);
  });
  app.post(path+"/unblock",async(req,res)=>{
    if(req.body?.action!=="clear-blocks"){res.sendStatus(400);return}
    await pool.query("DELETE FROM skill_blocks WHERE viewer=$1",[who(req)]);
    res.sendStatus(204);
  });

  app.use(path+"/owner",async(req,res,next)=>{
    if(!await owner(who(req))){res.sendStatus(403);return}
    next();
  });
  app.get(path+"/owner/outcomes",async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    res.json(await inTransaction(pool,async db=>{
      await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const budget=await budgetSummary(db,who(req));
      const costs=await costBreakdown(db);
      return {cohort:await outcomes(db),pool:budget,costs,operatorComputerMicros:await operatorComputers(db),
        ledger:summarizeLedger(costs,"rateUSDPerEUR" in budget ? budget.rateUSDPerEUR : undefined)};
    }));
  });
  // Fixed synthetic cases only. A read of the operator dashboard never invokes a worker.
  app.post(path+"/owner/modal-benchmark", async (req,res)=>{
    const requestId = req.body?.requestId;
    if (!/^Bearer [^ ]+$/.test(req.headers.authorization ?? "") || !uuid(requestId) ||
        req.body?.suite !== "inference-v1" || Object.keys(req.body).length !== 2) {
      res.sendStatus(400); return;
    }
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const score = await modalCompute(pool, { operation: "benchmark", input: {}, account: who(req),
      requestId, signal: controller.signal });
    if (res.destroyed) return;
    if (!score) { res.status(409).json({error:"unavailable"}); return; }
    res.json(score);
  });
  app.get(path+"/owner/video-costs",async(req,res)=>{
    res.json(await videoCosts(pool,who(req)));
  });
  app.get(path+"/owner/queue",async(_req,res)=>{
    const {rows}=await pool.query(`SELECT s.token,s.shared_title title,s.shared_items steps,
      ARRAY(SELECT reason FROM skill_reports WHERE token=s.token ORDER BY reported_at DESC LIMIT 20) reasons
      FROM learned_skills s WHERE (s.scope='public' AND NOT s.approved)
       OR EXISTS(SELECT FROM skill_reports WHERE token=s.token)
      ORDER BY EXISTS(SELECT FROM skill_reports WHERE token=s.token) DESC,s.saved_at LIMIT 100`);
    res.json(rows);
  });
  app.post(path+"/owner/review/:token",async(req,res)=>{
    const {action}=req.body??{}, token=req.params.token;
    if(!uuid(token)||!["approve","remove","suspend"].includes(action)){res.sendStatus(400);return}
    const ok=await inTransaction(pool,async db=>{
      const item=(await db.query("SELECT account_id FROM learned_skills WHERE token=$1 FOR UPDATE",[token])).rows[0];
      if(!item) return false;
      if(action==="approve"){
        await db.query("UPDATE learned_skills SET approved=true WHERE token=$1 AND scope='public'",[token]);
      }else if(action==="suspend"){
        await db.query("INSERT INTO skill_suspensions(creator) VALUES($1) ON CONFLICT DO NOTHING",[item.account_id]);
        await db.query("UPDATE learned_skills SET scope='private',token=NULL WHERE account_id=$1 AND token IS NOT NULL",[item.account_id]);
      }else{
        await db.query("UPDATE learned_skills SET scope='private',token=NULL WHERE token=$1",[token]);
      }
      await db.query("DELETE FROM skill_reports WHERE token=$1",[token]);
      return true;
    });
    res.sendStatus(ok?204:409);
  });
}
