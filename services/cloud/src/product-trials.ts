// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type { budgetSummary } from "./portfolio";
import { archive, arms, checkpoint, comparisons, evaluate, plans, poolStatus, type Group, type Run, type Trial } from "./product-decisions";
import type { Express, Request } from "express";
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { currentTrial } from "./workspace/experiments";

const actions = {
  "onboarding-v1":["exposed","draftOpened"],
  "progress-v1":["exposed","leftWhileBusy","stopRequested"],
  "followup-v1":["exposed","visible","inserted","dismissed"]
} as const;

export function productTrial(value=process.env.LUKAS_PRODUCT_TRIAL, pricing=currentTrial()):Trial|undefined {
  // A concurrent plan comparison would contaminate both outcomes.
  if (!pricing && value && Object.hasOwn(actions,value)) return value as Trial;
}
export function armFor(person:string, trial:Trial) {
  // A server-issued account UUID, never a device ID or a client-selected arm.
  // Stable across foreground refreshes, reinstalls and consent withdrawal.
  return (createHash("sha256").update("product-v1/"+trial+"/"+person.toLowerCase()).digest()[0] & 1)===0 ? "A":"B";
}
export function acceptsSignal(trial:Trial, data:unknown):data is {trial:Trial;event:string;ticket:string} {
  if(!data || typeof data!=="object" || Array.isArray(data))return false;
  const x=data as Record<string,unknown>;
  return Object.keys(x).length===3 && x.trial===trial && typeof x.event==="string" &&
    (actions[trial] as readonly string[]).includes(x.event) && typeof x.ticket==="string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x.ticket);
}

export const productSchema=`
CREATE TABLE IF NOT EXISTS product_trials (
  person uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  trial text NOT NULL, arm text NOT NULL CHECK(arm IN ('A','B')),
  ticket uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), consent int NOT NULL,
  entered timestamptz NOT NULL DEFAULT now(), build int NOT NULL,
  test_account boolean NOT NULL, PRIMARY KEY(person,trial));
CREATE TABLE IF NOT EXISTS product_signals (
  ticket uuid NOT NULL REFERENCES product_trials(ticket) ON DELETE CASCADE,
  event text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(ticket,event));
CREATE INDEX IF NOT EXISTS product_window ON product_trials(trial,entered);
CREATE TABLE IF NOT EXISTS product_previews (
  ticket uuid NOT NULL REFERENCES product_trials(ticket) ON DELETE CASCADE,
  request int PRIMARY KEY REFERENCES journey_turns(request) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS journey_person_turn ON journey_turns(account_id,at);

-- No invitation codes or lists of users. Retain the exclusion on the account
-- through expiry, revocation and normal deletion of the invitation receipt.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS ab_excluded boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION exclude_test_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id IS NOT NULL THEN
    UPDATE cloud.accounts SET ab_excluded=true WHERE id=NEW.account_id;
    DELETE FROM cloud.product_trials WHERE person=NEW.account_id;
    DELETE FROM cloud.desk_trials WHERE person=NEW.account_id;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER no_invite_trials AFTER INSERT OR UPDATE OF account_id ON invites
  FOR EACH ROW EXECUTE FUNCTION exclude_test_access();
CREATE OR REPLACE TRIGGER no_grant_trials AFTER INSERT OR UPDATE OF account_id ON temporary_plans
  FOR EACH ROW EXECUTE FUNCTION exclude_test_access();
UPDATE accounts SET ab_excluded=true WHERE NOT ab_excluded AND id IN (
  SELECT account_id FROM invites WHERE account_id IS NOT NULL
  UNION SELECT account_id FROM temporary_plans
  UNION SELECT person FROM product_trials WHERE test_account);
DELETE FROM product_trials t USING accounts a WHERE t.person=a.id AND a.ab_excluded;
DELETE FROM desk_trials t USING accounts a WHERE t.person=a.id AND a.ab_excluded;

-- Single-use analysis boundaries are shared by all workers.
CREATE TABLE IF NOT EXISTS product_runs (
  trial text PRIMARY KEY, started timestamptz NOT NULL DEFAULT now(), completed timestamptz);
ALTER TABLE product_runs ADD COLUMN IF NOT EXISTS step int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stopped boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS evidence jsonb, ADD COLUMN IF NOT EXISTS archive jsonb,
  ADD COLUMN IF NOT EXISTS invalidated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reason text, ADD COLUMN IF NOT EXISTS purged boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION invalidate_product_result() RETURNS trigger LANGUAGE plpgsql AS $ab_change$
BEGIN
  -- A changed sample must not get a second attempt at a consumed boundary.
  UPDATE cloud.product_runs SET invalidated=invalidated OR evidence IS NOT NULL OR stopped
    OR completed IS NOT NULL,evidence=NULL WHERE trial=OLD.trial AND NOT purged;
  RETURN OLD;
END $ab_change$;
CREATE OR REPLACE TRIGGER product_sample_changed AFTER DELETE ON product_trials
  FOR EACH ROW EXECUTE FUNCTION invalidate_product_result();
INSERT INTO product_runs(trial,started)
  SELECT trial,min(entered) FROM product_trials GROUP BY trial ON CONFLICT DO NOTHING;
`;

// Called hourly, independently of opening the operator panel. Keep enrollment
// and the decision about closing the last slot serialized across replicas.
export async function sealProductRuns(pool:pg.Pool) {
  const {rows}=await pool.query<{trial:Trial}>("SELECT trial FROM product_runs WHERE completed IS NULL");
  for(const {trial} of rows) {
    if(!Object.hasOwn(plans,trial)) continue;
    await inTransaction(pool,async db=>{
      await db.query("SELECT pg_advisory_xact_lock(726513978)");
      const {rows:[run]}=await db.query<Run>(`SELECT *,
        started<=now()-interval '1920 hours' AS closed,
        started<=now()-interval '90 days' AS expired
        FROM product_runs WHERE trial=$1 AND completed IS NULL FOR UPDATE`,[trial]);
      if(!run) return;
      const interrupted=run.reason==="interrupted" || productTrial()!==trial;
      const {rows:[counts]}=await db.query<{na:number;nb:number;da:number;db:number}>(`
        SELECT count(*) FILTER(WHERE arm='A')::int na,count(*) FILTER(WHERE arm='B')::int nb,
          count(*) FILTER(WHERE arm='A' AND entered<=now()-interval '192 hours')::int da,
          count(*) FILTER(WHERE arm='B' AND entered<=now()-interval '192 hours')::int db
        FROM product_trials t JOIN accounts a ON a.id=t.person
        WHERE trial=$1 AND NOT t.test_account AND NOT a.ab_excluded`,[trial]);
      const {na,nb,da,db:doneB}=counts;
      const full=na>=plans[trial].perArm && nb>=plans[trial].perArm;
      let step=run.step,reason=interrupted?"interrupted":run.reason;
      let evidence=run.evidence;
      if(!reason && !run.closed && !full) {
        const size=checkpoint(trial,step+1);
        if(step>=3 || Math.min(da,doneB)<size) return;
        // A fast enrollment wave can pass multiple checkpoints between sweeps.
        // Consume each eligible prefix once, in order, never selecting the best.
        while(step<3 && Math.min(da,doneB)>=checkpoint(trial,step+1)) {
          step++;
          const prefix=await productRows(db,trial,checkpoint(trial,step));
          const [a,b]=arms(prefix,trial);
          if(a?.n7!==checkpoint(trial,step) || b?.n7!==checkpoint(trial,step)) break;
          evidence=evaluate(trial,prefix,step);
          if(evidence && evidence.signal!=="uncertain") {
            reason="early";
            break;
          }
          evidence=null;
        }
      }
      const closing=!!reason || run.closed || full;
      // Preserve D7 for everyone already enrolled, including any overrun.
      if(!closing || da!==na || doneB!==nb) {
        await db.query(`UPDATE product_runs SET step=$2,stopped=$3,reason=$4,evidence=$5
          WHERE trial=$1`,[trial,step,closing,reason??(full?"target":run.closed?"time":null),evidence]);
        return;
      }
      const sample=run.expired || interrupted ? [] : await productRows(db,trial);
      if(!reason) reason=full?"target":"time";
      if(reason!=="early" && !run.expired && !interrupted) {
        step=4;
        evidence=evaluate(trial,sample,step);
      }
      await db.query(`UPDATE product_runs SET completed=now(),stopped=true,step=$2,
        reason=$3,evidence=$4,archive=$5 WHERE trial=$1`,[trial,step,
        run.expired?"interrupted":reason,
        interrupted || run.invalidated || run.expired ? null : evidence,
        run.invalidated ? null : archive(trial,sample)]);
    });
  }
}

export async function offerTrial(db:Db,person:string) {
  const name=productTrial();
  if(!name)return null;
  const plan=plans[name];
  const {rows:[row]}=await db.query(`SELECT t.arm,t.ticket,t.entered+interval '30 days' AS expiry,
    (t.entered IS NULL AND ($2<>'onboarding-v1' OR
      (a.met_at IS NULL AND a.created_at>now()-interval '24 hours' AND
       NOT EXISTS (SELECT FROM conversations c JOIN messages m ON m.conversation_id=c.id
         WHERE c.account_id=a.id AND m.interactive AND m.role='user')))) AS eligible
    FROM accounts a LEFT JOIN product_trials t ON t.person=a.id AND t.trial=$2
    LEFT JOIN product_runs run ON run.trial=$2
    WHERE a.id=$1 AND a.guest_left IS NULL AND a.stopped_at IS NULL
    AND NOT a.ab_excluded AND NOT coalesce(t.test_account,false)
    AND run.completed IS NULL AND run.reason IS DISTINCT FROM 'interrupted'
    AND ($3::text IS NULL OR EXISTS (SELECT FROM product_runs WHERE trial=$3 AND completed IS NOT NULL))
    AND (t.entered IS NOT NULL OR (NOT coalesce(run.stopped,false)
      AND (run.started IS NULL OR run.started>now()-interval '1920 hours')
      AND (SELECT count(*) FROM product_trials p JOIN accounts b ON b.id=p.person
        WHERE p.trial=$2 AND p.arm=$4 AND NOT p.test_account AND NOT b.ab_excluded)<$5))
    AND (t.entered IS NULL OR t.entered>now()-interval '30 days')
    AND NOT EXISTS (SELECT FROM product_trials p WHERE p.person=a.id AND p.trial<>$2
      AND p.entered>now()-interval '30 days')`,[person,name,plan.previous,armFor(person,name),plan.perArm]);
  return row && (row.eligible || row.arm) ? {name,...row} : null;
}

// Only enrolled follow-up participants have a link to a proposed reply.
// Deleting a chat or withdrawing independently removes it.
export async function markPreview(db:Db,person:string,request:number) {
  if(productTrial()!=="followup-v1")return;
  await db.query(`INSERT INTO product_previews(ticket,request)
    SELECT t.ticket,j.request FROM product_trials t JOIN journey_turns j ON j.account_id=t.person
    JOIN messages m ON m.id=j.response JOIN accounts a ON a.id=t.person
    WHERE NOT a.ab_excluded AND NOT t.test_account AND t.person=$1 AND t.trial='followup-v1' AND j.request=$2 AND j.result='saved'
      AND j.at>=t.entered AND m.created_at>=j.at AND m.created_at<t.entered+interval '24 hours'
    ON CONFLICT DO NOTHING`,[person,request]);
}

const root="/api/cloud/product-trials";
export function productRoutes(app:Express,pool:pg.Pool,who:(req:Request)=>string) {
  app.post(root,async(req,res)=>{
    const active=productTrial(),person=who(req),b=req.body;
    if(!active || !b || b.trial!==active || b.consent!==2 || Object.keys(b).length!==3 ||
       !Number.isInteger(b.build)||b.build<0||b.build>2147483647){res.sendStatus(400);return}
    const result=await inTransaction(pool,async db=>{
      // Serialize the last slot across replicas, then recount in a new
      // READ COMMITTED statement. Never rebalance an account into another arm.
      await db.query("SELECT pg_advisory_xact_lock(726513978)");
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[person]);
      const offer=await offerTrial(db,person);
      if(!offer||offer.name!==active)return null;
      if(offer.arm)return offer;
      await db.query("INSERT INTO product_runs(trial) VALUES ($1) ON CONFLICT DO NOTHING",[active]);
      await db.query(`INSERT INTO product_trials(person,trial,arm,consent,build,test_account)
        VALUES ($1,$2,$3,2,$4,false) ON CONFLICT(person,trial) DO NOTHING`,
        [person,active,armFor(person,active),b.build]);
      return offerTrial(db,person);
    });
    if(!result){res.sendStatus(409);return}
    res.json(result);
  });
  app.delete(root,async(req,res)=>{
    const person=who(req);
    await inTransaction(pool,async db=>{
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[person]);
      await db.query("DELETE FROM product_trials WHERE person=$1",[person]);
    });
    res.status(204).end();
  });
  app.post(root+"/signal",async(req,res)=>{
    const name=productTrial(),b:unknown=req.body;
    if(!name || !acceptsSignal(name,b)){res.sendStatus(400);return}
    // Deduplicate per enrolled account. A retry or a second device cannot
    // manufacture more participants. A revoked ticket cannot be resurrected.
    const result=await pool.query(`WITH active AS (
      SELECT t.ticket FROM product_trials t JOIN accounts a ON a.id=t.person
      WHERE t.person=$1 AND trial=$2 AND ticket=$3 AND NOT a.ab_excluded AND NOT t.test_account
      AND entered>now()-interval '30 days'
      AND EXISTS(SELECT FROM product_runs r WHERE r.trial=t.trial AND r.completed IS NULL
        AND r.reason IS DISTINCT FROM 'interrupted') FOR KEY SHARE OF t
    ), written AS (
      INSERT INTO product_signals(ticket,event) SELECT ticket,$4 FROM active ON CONFLICT DO NOTHING
    ) SELECT ticket FROM active`,[who(req),name,b.ticket,b.event]);
    if(!result.rowCount){res.sendStatus(404);return}
    res.status(204).end();
  });
}

// Keep assignment, actual exposure, account and attempt denominators distinct.
// Only fully observed windows contribute to 24 h, D1 and D7 rates.
async function productRows(db:Db,trial:Trial|null=null,perArm:number|null=null) {
  const {rows}=await db.query<Group>(`WITH eligible AS (
    SELECT t.*,row_number() OVER(PARTITION BY t.trial,t.arm ORDER BY t.entered,t.ticket) AS position_in_arm
    FROM product_trials t JOIN accounts a ON a.id=t.person JOIN product_runs r ON r.trial=t.trial
    WHERE t.entered>now()-interval '90 days' AND NOT t.test_account AND NOT a.ab_excluded
      AND r.started>now()-interval '90 days' AND NOT r.purged
      AND ($1::text IS NULL OR t.trial=$1)
  ), cohort AS (
    SELECT t.*,events.shown,events.used,events.left_busy,events.clicked_stop,events.visible,events.dismissed,
      t.entered<=now()-interval '24 hours'-CASE WHEN t.trial='followup-v1' THEN interval '10 minutes' ELSE interval '0' END AS day0,
      t.entered<=now()-interval '48 hours' AS day1,
      t.entered<=now()-interval '192 hours' AS day7,
      first_day.*,history.d1,history.d7,
      EXISTS(SELECT FROM operator_resets r WHERE r.account_id=t.person AND r.at<t.entered+interval '24 hours'
        AND r.period_end>t.entered) was_reset,
      budget.booked,budget.estimated,budget.held
    FROM eligible t
    CROSS JOIN LATERAL (
      SELECT bool_or(event='exposed') shown,bool_or(event IN ('draftOpened','inserted')) used,
        bool_or(event='stopRequested') clicked_stop,bool_or(event='visible') visible,bool_or(event='dismissed') dismissed,bool_or(event='leftWhileBusy') left_busy
      FROM product_signals s WHERE s.ticket=t.ticket AND s.at<t.entered+interval '24 hours'
    ) events
    CROSS JOIN LATERAL (
      SELECT count(*) requests,count(*) FILTER(WHERE j.result='saved') saved,
        count(*) FILTER(WHERE j.result='stopped') stopped,count(*) FILTER(WHERE j.result IN ('failed','limit')) failed,
        count(*) FILTER(WHERE m.rating IS TRUE) positive,count(m.rating) rated,
        bool_or(j.result='saved' AND m.created_at<t.entered+interval '10 minutes') quick,
        count(*) FILTER(WHERE p.request IS NOT NULL AND j.result='saved' AND m.created_at<=now()-interval '10 minutes') previews,
        count(*) FILTER(WHERE p.request IS NOT NULL AND j.result='saved' AND m.created_at<=now()-interval '10 minutes'
          AND EXISTS(SELECT FROM messages n WHERE n.conversation_id=m.conversation_id
            AND n.id>m.id AND n.interactive AND n.role='user'
            AND n.created_at>=m.created_at AND n.created_at<m.created_at+interval '10 minutes')) followed
      FROM journey_turns j LEFT JOIN messages m ON m.id=j.response
      LEFT JOIN product_previews p ON p.request=j.request AND p.ticket=t.ticket
      WHERE j.account_id=t.person AND j.at>=t.entered AND j.at<t.entered+interval '24 hours'
    ) first_day
    CROSS JOIN LATERAL (
      SELECT bool_or(m.created_at>=t.entered+interval '24 hours' AND m.created_at<t.entered+interval '48 hours') d1,
        bool_or(m.created_at>=t.entered+interval '168 hours') d7
      FROM conversations c JOIN messages m ON m.conversation_id=c.id
      WHERE c.account_id=t.person AND m.interactive AND m.role='user'
        AND m.created_at>=t.entered+interval '24 hours' AND m.created_at<t.entered+interval '192 hours'
    ) history
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(micros) FILTER(WHERE NOT held AND NOT estimated),0) booked,
        coalesce(sum(micros) FILTER(WHERE NOT held AND estimated),0) estimated,
        coalesce(sum(micros) FILTER(WHERE held),0) held
      FROM charges WHERE paid AND NOT operator_computer AND account_id=t.person
        AND at>=t.entered AND at<t.entered+interval '24 hours'
    ) budget
    WHERE $2::int IS NULL OR t.position_in_arm<=$2
  ) SELECT trial,arm,test_account AS tester,count(*)::int assigned,
    count(*) FILTER(WHERE day0)::int mature,count(*) FILTER(WHERE day0 AND shown)::int exposed,
    count(*) FILTER(WHERE day0 AND visible)::int visible,count(*) FILTER(WHERE day0 AND used)::int used,
    count(*) FILTER(WHERE day0 AND clicked_stop)::int cancellations,
    count(*) FILTER(WHERE day0 AND left_busy)::int departed,count(*) FILTER(WHERE day0 AND dismissed)::int dismissed,
    count(*) FILTER(WHERE day0 AND quick)::int quick,count(*) FILTER(WHERE day0 AND was_reset)::int resets,
    count(*) FILTER(WHERE day0 AND requests>0)::int activated,
    count(*) FILTER(WHERE day0 AND saved>0)::int answered,
    count(*) FILTER(WHERE day1)::int n1,count(*) FILTER(WHERE day1 AND d1)::int d1,
    count(*) FILTER(WHERE day7)::int n7,count(*) FILTER(WHERE day7 AND d7)::int d7,
    coalesce(sum(requests) FILTER(WHERE day0),0)::int requests,
    coalesce(sum(saved) FILTER(WHERE day0),0)::int saved,
    coalesce(sum(failed) FILTER(WHERE day0),0)::int failed,
    coalesce(sum(stopped) FILTER(WHERE day0),0)::int stopped,
    coalesce(sum(positive) FILTER(WHERE day0),0)::int positive,
    coalesce(sum(rated) FILTER(WHERE day0),0)::int rated,
    coalesce(sum(previews) FILTER(WHERE day0),0)::int previews,
    coalesce(sum(followed) FILTER(WHERE day0),0)::int followed,
    bool_and(consent=2) AS "archiveAllowed",
    count(*) FILTER(WHERE day0 AND CASE trial WHEN 'onboarding-v1' THEN true
      WHEN 'progress-v1' THEN requests>0 ELSE previews>0 END)::int AS contributors,
    count(*) FILTER(WHERE day0 AND CASE trial WHEN 'onboarding-v1' THEN quick IS TRUE
      WHEN 'progress-v1' THEN stopped>0 ELSE followed>0 END)::int AS "withEvent",
    count(*) FILTER(WHERE day0 AND CASE trial WHEN 'onboarding-v1' THEN quick IS NOT TRUE
      WHEN 'progress-v1' THEN requests>stopped ELSE previews>followed END)::int AS "withoutEvent",
    -- Account-level second moments for cluster-robust ratio intervals.
    sum(stopped::float8*stopped) FILTER(WHERE day0) AS ss,
    sum(stopped::float8*requests) FILTER(WHERE day0) AS sr,
    sum(requests::float8*requests) FILTER(WHERE day0) AS rr,
    sum(followed::float8*followed) FILTER(WHERE day0) AS ff,
    sum(followed::float8*previews) FILTER(WHERE day0) AS fp,
    sum(previews::float8*previews) FILTER(WHERE day0) AS pp,
    sum(booked+estimated+held) FILTER(WHERE day0)::text AS micros,
    (avg(booked) FILTER(WHERE day0)/1e6)::float8 AS booked,
    (avg(estimated) FILTER(WHERE day0)/1e6)::float8 AS estimated,
    (avg(held) FILTER(WHERE day0)/1e6)::float8 AS held
  FROM cohort GROUP BY trial,arm,test_account ORDER BY trial,test_account,arm`,[trial,perArm]);
  return rows;
}

export async function productMetrics(db:Db,pool:Awaited<ReturnType<typeof budgetSummary>>) {
  const rows=await productRows(db);
  const runs=await db.query<Run>(`SELECT trial,completed IS NOT NULL AS sealed,
    step,reason,evidence,archive,invalidated,stopped,
    started<=now()-interval '1920 hours' AS closed,
    started<=now()-interval '90 days' AS expired FROM product_runs`);
  const budget=poolStatus(pool);
  const states=comparisons(rows,runs.rows,budget.state);
  const selected=states.find(s=>s.trial===productTrial());
  const active=selected && !selected.sealed && selected.reason!=="interrupted" && selected.state!=="locked" ? selected.trial : "";
  // The per-account moments are only inputs to the server's interval calculations.
  const groups=rows.map(({ss,sr,rr,ff,fp,pp,micros,contributors,withEvent,withoutEvent,archiveAllowed,...group})=>group);
  return {active,groups,budget,comparisons:states};
}
