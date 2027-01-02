// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type { Express, Request } from "express";
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { currentTrial } from "./workspace/experiments";

const actions = {
  "onboarding-v1":["exposed","draftOpened"],
  "progress-v1":["exposed","leftWhileBusy","stopRequested"],
  "followup-v1":["exposed","visible","inserted","dismissed"]
} as const;
type Trial = keyof typeof actions;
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
`;

export async function offerTrial(db:Db,person:string) {
  const name=productTrial();
  if(!name)return null;
  const {rows:[row]}=await db.query(`SELECT t.arm,t.ticket,t.entered+interval '30 days' AS expiry,
    (t.entered IS NULL AND ($2<>'onboarding-v1' OR
      (a.met_at IS NULL AND a.created_at>now()-interval '24 hours' AND
       NOT EXISTS (SELECT FROM conversations c JOIN messages m ON m.conversation_id=c.id
         WHERE c.account_id=a.id AND m.interactive AND m.role='user')))) AS eligible
    FROM accounts a LEFT JOIN product_trials t ON t.person=a.id AND t.trial=$2
    WHERE a.id=$1 AND a.guest_left IS NULL AND a.stopped_at IS NULL
    AND (t.entered IS NULL OR t.entered>now()-interval '30 days')
    AND NOT EXISTS (SELECT FROM product_trials p WHERE p.person=a.id AND p.trial<>$2
      AND p.entered>now()-interval '30 days')`,[person,name]);
  return row && (row.eligible || row.arm) ? {name,...row} : null;
}

// Only enrolled follow-up participants have a link to a proposed reply.
// Deleting a chat or withdrawing independently removes it.
export async function markPreview(db:Db,person:string,request:number) {
  if(productTrial()!=="followup-v1")return;
  await db.query(`INSERT INTO product_previews(ticket,request)
    SELECT t.ticket,j.request FROM product_trials t JOIN journey_turns j ON j.account_id=t.person
    JOIN messages m ON m.id=j.response
    WHERE t.person=$1 AND t.trial='followup-v1' AND j.request=$2 AND j.result='saved'
      AND j.at>=t.entered AND m.created_at>=j.at AND m.created_at<t.entered+interval '24 hours'
    ON CONFLICT DO NOTHING`,[person,request]);
}

const root="/api/cloud/product-trials";
export function productRoutes(app:Express,pool:pg.Pool,who:(req:Request)=>string) {
  app.post(root,async(req,res)=>{
    const active=productTrial(),person=who(req),b=req.body;
    if(!active || !b || b.trial!==active || b.consent!==1 || Object.keys(b).length!==3 ||
       !Number.isInteger(b.build)||b.build<0||b.build>2147483647){res.sendStatus(400);return}
    const result=await inTransaction(pool,async db=>{
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[person]);
      const offer=await offerTrial(db,person);
      if(!offer||offer.name!==active)return null;
      if(offer.arm)return offer;
      await db.query(`INSERT INTO product_trials(person,trial,arm,consent,build,test_account)
        SELECT $1,$2,$3,1,$4,(EXISTS(SELECT FROM invites WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>now())
          OR EXISTS(SELECT FROM temporary_plans WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>now()))
        ON CONFLICT(person,trial) DO NOTHING`,[person,active,armFor(person,active),b.build]);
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
      SELECT ticket FROM product_trials WHERE person=$1 AND trial=$2 AND ticket=$3
      AND entered>now()-interval '30 days' FOR KEY SHARE
    ), written AS (
      INSERT INTO product_signals(ticket,event) SELECT ticket,$4 FROM active ON CONFLICT DO NOTHING
    ) SELECT ticket FROM active`,[who(req),name,b.ticket,b.event]);
    if(!result.rowCount){res.sendStatus(404);return}
    res.status(204).end();
  });
}

// Keep assignment, actual exposure, account and attempt denominators distinct.
// Only fully observed windows contribute to 24 h, D1 and D7 rates.
export async function productMetrics(db:Db) {
  const {rows}=await db.query(`WITH cohort AS (
    SELECT t.*,events.shown,events.used,events.left_busy,events.clicked_stop,events.visible,events.dismissed,
      t.entered<=now()-interval '24 hours'-CASE WHEN t.trial='followup-v1' THEN interval '10 minutes' ELSE interval '0' END AS day0,
      t.entered<=now()-interval '48 hours' AS day1,
      t.entered<=now()-interval '192 hours' AS day7,
      first_day.*,history.d1,history.d7,
      EXISTS(SELECT FROM operator_resets r WHERE r.account_id=t.person AND r.at<t.entered+interval '24 hours'
        AND r.period_end>t.entered) was_reset,
      budget.booked,budget.estimated,budget.held
    FROM product_trials t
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
    WHERE t.entered>now()-interval '90 days'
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
    (avg(booked) FILTER(WHERE day0)/1e6)::float8 AS booked,
    (avg(estimated) FILTER(WHERE day0)/1e6)::float8 AS estimated,
    (avg(held) FILTER(WHERE day0)/1e6)::float8 AS held
  FROM cohort GROUP BY trial,arm,test_account ORDER BY trial,test_account,arm`);
  return {active:productTrial()??"",groups:rows};
}
