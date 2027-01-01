// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Pool, PoolClient } from "pg";
import { randomUUID,createHash } from "node:crypto";
import { inTransaction } from "../db";
import { eligible } from "./market";
import { fee, launch, preview, rate, webPrice } from "./pricing";
import { merchant, stripe, storefront, type PaymentRail } from "./payments";
import { Rejected, uuid } from "./rooms";
import { storeMode } from "./store";

const nowDay=()=>new Date().toISOString().slice(0,10);
export async function estimate(db:PoolClient,seller:string,target:number) {
  const account=merchant(seller);
  const quote=preview(target,await launch(db),nowDay(),account?.costs??{bps:0,fixed:0});
  return {...quote,webConfigured:!!account?.approved,webEnabled:!!account?.approved&&!!storefront()};
}
function price(item:any,bps:number) {
  const m=merchant(item.creator);
  if(!m?.approved)return;
  const q=webPrice(item.target_eur,bps,m.costs);
  const digest=createHash("sha256").update(JSON.stringify([item.edition,m.profile,m.name,bps,q])).digest("hex");
  return {id:item.edition,title:item.title,summary:item.summary,seller:m.name,
    gross:q.gross,digest,owned:!!item.owned};
}
const query=`SELECT o.id,o.creator,e.id AS edition,e.title,e.summary,e.target_eur,
  (EXISTS(SELECT FROM desk_sales s WHERE s.buyer=$1 AND s.offer=o.id AND s.environment=$2 AND NOT s.revoked)
   OR EXISTS(SELECT FROM desk_web_orders w WHERE w.buyer=$1 AND w.offer=o.id AND w.environment=$2 AND w.state='paid')) owned
  FROM desk_offers o JOIN desk_editions e ON o.id=e.offer WHERE (${eligible}) AND o.paid AND o.product IS NOT NULL
  AND e.target_eur IS NOT NULL AND o.creator<>$1`;

export async function catalogue(db:PoolClient,buyer:string) {
  const site=storefront(),start=await launch(db),today=nowDay();
  if(!site||!start||today<start)throw new Rejected(404);
  const rows=(await db.query(query+" ORDER BY e.submitted DESC LIMIT 200",[buyer,site.mode])).rows;
  return rows.flatMap(row=>{const p=price(row,rate(start,today));return p?[p]:[]});
}

export async function checkout(pool:Pool,buyer:string,edition:unknown,digest:unknown,rail:PaymentRail=stripe){
  const site=storefront();
  if(!site)throw new Rejected(404);
  const reservation=await inTransaction(pool,async db=>{
    const active=await db.query(`SELECT FROM accounts WHERE id=$1 AND stopped_at IS NULL
      AND EXISTS(SELECT FROM identities WHERE account_id=$1) FOR NO KEY UPDATE`,[buyer]);
    if(!active.rowCount)throw new Rejected(403);
    const item=(await db.query(query+" AND e.id=$3 FOR UPDATE OF o,e",[buyer,site.mode,uuid(edition)])).rows[0];
    const start=await launch(db),today=nowDay();
    if(!item||!start||item.owned)throw new Rejected(409);
    const bps=rate(start,today),p=price(item,bps),m=merchant(item.creator);
    if(!m||!p||p.digest!==digest)throw new Rejected(409);
    const prior=(await db.query(`SELECT * FROM desk_web_orders WHERE offer=$1 AND buyer=$2 AND environment=$3
      AND state IN ('creating','open','paid','review') FOR UPDATE`,[item.id,buyer,site.mode])).rows[0];
    if(prior){
      if(prior.provider!=="stripe"||prior.state==="paid")throw new Rejected(409);
      const stale=prior.profile!==m.profile||prior.gross!==p.gross||prior.edition!==item.edition||
        prior.commission_bps!==bps||prior.seller!==item.creator;
      if(prior.state==="open" && prior.payment)return {order:prior,stale};
      // A lost create response may only be recovered under exactly the same idempotency key.
      const age=Date.now()-new Date(prior.created).getTime();
      if(stale||prior.payment||age<30000||age>=23*3600000)throw new Rejected(409);
      return {order:prior,stale:false};
    }
    const q=webPrice(item.target_eur,bps,m.costs);
    const order=(await db.query(`INSERT INTO desk_web_orders(id,offer,edition,buyer,seller,profile,environment,
      sale_day,gross,commission_bps,platform,processor_estimate,provider,state,seller_name)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'stripe','creating',$13) RETURNING *`,
      [randomUUID(),item.id,item.edition,buyer,item.creator,m.profile,site.mode,today,p.gross,bps,q.platform,q.processor,m.name])).rows[0];
    return {order,stale:false};
  });
  const {order,stale}=reservation;
  if(stale){
    // A changed edition or tariff must not leave two payable intents. Never assume a cancellation succeeded.
    await rail.cancel(order);
    await syncOrder(pool,order.id,undefined,buyer,rail);
    throw new Rejected(409);
  }
  try{
    const result=await rail.prepare(order);
    const saved=await pool.query(`UPDATE desk_web_orders SET payment=$2,state='open'
      WHERE id=$1 AND buyer=$3 AND provider='stripe' AND
      ((state IN ('creating','review') AND payment IS NULL) OR (state='open' AND payment=$2))`,
      [order.id,result.payment,buyer]);
    if(!saved.rowCount)throw new Rejected(409);
    // Only the authenticated buyer sees the scoped client secret. It never enters the database.
    return {order:order.id,profile:order.profile,publishable:site.publishable,
      clientSecret:result.clientSecret,gross:order.gross,mode:site.mode};
  }catch(error){
    if(!order.payment)await pool.query("UPDATE desk_web_orders SET state=$2 WHERE id=$1 AND state='creating'",
      [order.id,error instanceof Rejected&&error.status===403?"failed":"review"]);
    if(error instanceof Rejected)throw error;
    throw new Rejected(503);
  }
}

// The webhook only wakes the reconciler. Never trust a client or webhook status.
export async function syncOrder(pool:Pool,id:string,notification:string|undefined,buyer?:string,rail:PaymentRail=stripe) {
  const o=(await pool.query("SELECT * FROM desk_web_orders WHERE id=$1 AND environment=$2 AND ($3::uuid IS NULL OR buyer=$3)",
    [uuid(id),storeMode(),buyer??null])).rows[0];
  if(!o||o.provider!=="stripe")throw new Rejected(404);
  if(!o.payment)throw new Rejected(503);
  if(!buyer&&notification!==o.payment)throw new Rejected(404);
  const update=await rail.status(o);
  await inTransaction(pool,async db=>{
    await db.query("SELECT FROM desk_offers WHERE id=$1 FOR UPDATE",[o.offer]);
    const current=(await db.query("SELECT * FROM desk_web_orders WHERE id=$1 FOR UPDATE",[o.id])).rows[0];
    if(current.version!==o.version)throw new Rejected(503); // retry from fresh provider data
    if(update.state===o.state && update.reversed===o.reversed)return;
    if(["paid","reversed"].includes(o.state)&&!["paid","reversed"].includes(update.state))throw new Rejected(409);
    const before=o.state==="paid"?o.gross-o.reversed:0;
    const after=update.state==="paid"?o.gross-update.reversed:0;
    await db.query(`UPDATE desk_web_orders SET state=$2,reversed=$3,version=version+1 WHERE id=$1`,[o.id,update.state,update.reversed]);
    if(before!==after || (update.state==="reversed" && o.state==="open")){
      await db.query(`INSERT INTO desk_web_movements(order_id,version,gross_delta,fee_delta,reason)
        VALUES($1,$2,$3,$4,$5)`,[o.id,o.version+1,after-before,fee(after,o.commission_bps)-fee(before,o.commission_bps),update.state]);
    }
    if(!after&&current.buyer && update.state==="reversed"){
      await db.query(`DELETE FROM learned_skills s USING desk_installs i WHERE i.offer=$1 AND i.person=$2
        AND i.copy=s.id AND s.account_id=$2 AND s.imported
        AND NOT EXISTS(SELECT FROM desk_sales WHERE offer=$1 AND buyer=$2 AND environment=$3 AND NOT revoked)
        AND NOT EXISTS(SELECT FROM desk_web_orders WHERE offer=$1 AND buyer=$2 AND environment=$3 AND state='paid')`,
        [o.offer,current.buyer,o.environment]);
    }
  });
  return {state:update.state};
}
