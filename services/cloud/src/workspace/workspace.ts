// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express,Request,RequestHandler } from "express";
import type { Pool,PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { inTransaction } from "../db";
import { assignment, logEvent, metrics } from "./experiments";
import { Rejected, uuid, line, projects, projectAction, type Data } from "./rooms";
import { marketAction, offers, photo } from "./market";
import { flows,libraryAction } from "./library";
import type { AppleStore } from "../apple-store";
import { catalogue,estimate } from "./checkout";
import { buySkill,refreshPurchases,purchaseStatus } from "./shop";
import { launch,minor,regularFrom } from "./pricing";
import { receive,storeMode } from "./store";

const base="/api/cloud/workspace";
const escape=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

export function sharedResults(app:Express,pool:Pool,limit:RequestHandler) {
  app.get("/result/:id",limit,async(req,res)=>{
    const row=(await pool.query(`SELECT title,body FROM desk_links
      WHERE id::text=$1 AND expires>now() AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=person)`,
      [String(req.params.id).toLowerCase()])).rows[0];
    if(!row){res.sendStatus(404);return}
    res.set({"Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","Referrer-Policy":"no-referrer"}).type("html").send(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${escape(row.title)} · L.U.K.A.S.</title><style>body{margin:8vh auto;padding:1.3rem;max-width:42rem;color:#17263a;background:#faf9f5;font:17px/1.6 system-ui;overflow-wrap:anywhere}article{white-space:pre-wrap}a{color:#1454ad}</style>
      <a href="https://hareb.digital/" rel="noreferrer">L.U.K.A.S. · Hareb Digital</a>
      <h1>${escape(row.title)}</h1><article>${escape(row.body)}</article>`);
  });
}

async function options(db:PoolClient,a:string,b:Data) {
  const cmd=b.action;
  if(cmd==="profile"){
    const nick=line(b.nickname,32,true);
    if(nick && !/^[\p{L}\p{N}_. -]{2,32}$/u.test(nick))throw new Rejected();
    await db.query(`UPDATE desk_options SET nickname=$2,profile_key=CASE WHEN $2='' THEN NULL
      ELSE coalesce(profile_key,$3) END WHERE person=$1`,[a,nick,randomUUID()]);
  }else if(cmd==="interests"){
    const focus=line(b.focus,20,true);
    if(!["","code","video","organize","analysis"].includes(focus))throw new Rejected();
    await db.query("UPDATE desk_options SET focus=$2,topics=$3 WHERE person=$1",[a,focus,line(b.topics,130,true)]);
  }else if(cmd==="consent"){
    const key=line(b.key,20);
    if(!["upkeep","background","research"].includes(key)||typeof b.on!=="boolean") throw new Rejected();
    if(key==="research"){
      await db.query("UPDATE desk_options SET research=$2 WHERE person=$1",[a,b.on]);
      if(!b.on)await db.query("DELETE FROM desk_trials WHERE person=$1",[a]);
    }else if(key==="upkeep") await db.query("UPDATE desk_options SET upkeep=$2 WHERE person=$1",[a,b.on]);
    else await db.query("UPDATE desk_options SET background=$2,language=$3 WHERE person=$1",[a,b.on,b.language==="de"?"de":"en"]);
  }else throw new Rejected();
}

async function summary(db:PoolClient,a:string,owner:boolean) {
  const rows=async(sql:string)=> (await db.query(sql,[a])).rows;
  const settings=(await rows("SELECT research,focus,topics,nickname,upkeep,background FROM desk_options WHERE person=$1"))[0];
  const days=(await rows(`SELECT max(m.created_at) AS active_hour FROM messages m JOIN conversations c ON m.conversation_id=c.id
    WHERE c.account_id=$1 AND m.role='user' AND m.interactive AND m.created_at>=now()-interval '366 days'
    GROUP BY date_trunc('hour',m.created_at) ORDER BY active_hour DESC LIMIT 2000`)).map(x=>x.active_hour);
  const start=await launch(db);
  return {settings,days,mode:storeMode(),marketStart:start,regularFrom:start?regularFrom(start):null,
    salesOpen:!!start && new Date().toISOString().slice(0,10)>=start,trial:settings.research ? await assignment(db,a) : null,
    metrics:owner?await metrics(db):[],projects:await projects(db,a),
    links:await rows("SELECT id,title,expires FROM desk_links WHERE person=$1 AND expires>now() ORDER BY expires DESC"),
    feed:(await db.query("SELECT id,title,topic,summary,posted FROM desk_feed ORDER BY posted DESC LIMIT 100")).rows,
    archive:await rows("SELECT id,text FROM desk_archive WHERE person=$1 AND archived>=now()-interval '30 days' ORDER BY archived DESC LIMIT 100"),
    offers:await offers(db,a,owner), flows:await flows(db,a,owner),
    webEarnings:await rows(`SELECT count(DISTINCT w.id)::int sales,sum(m.gross_delta)::text gross,
      sum(m.fee_delta)::text commission FROM desk_web_orders w JOIN desk_web_movements m ON m.order_id=w.id
      WHERE w.seller=$1 GROUP BY w.seller`),
    proceeds:await rows(`SELECT currency,sum(creator_minor)::text AS minor FROM desk_revenue r
      JOIN desk_offers o ON o.id=r.offer WHERE creator=$1 GROUP BY currency`)};
}

export async function exportWorkspace(db:Pool,a:string) {
  const mine=async(sql:string)=>(await db.query(sql,[a])).rows;
  return {settings:await mine("SELECT * FROM desk_options WHERE person=$1"),
    trials:await mine("SELECT trial,arm,entered FROM desk_trials WHERE person=$1"),
    events:await mine("SELECT trial,event,at FROM desk_events WHERE person=$1"),
    links:await mine("SELECT title,body,expires FROM desk_links WHERE person=$1 AND expires>now()"),
    rooms:await inTransaction(db,client=>projects(client,a)),archive:await mine("SELECT text,archived FROM desk_archive WHERE person=$1"),
    flows:await mine("SELECT title,graph,published FROM desk_flows WHERE person=$1"),
    editions:await mine("SELECT title,summary,steps,state,submitted FROM desk_editions e JOIN desk_offers o ON o.id=e.offer WHERE creator=$1"),
    purchases:await mine("SELECT offer,environment,revoked FROM desk_sales WHERE buyer=$1"),
    webPurchases:await mine("SELECT offer,environment,gross,reversed,state,created FROM desk_web_orders WHERE buyer=$1"),
    webSales:await mine("SELECT offer,environment,gross,platform,commission_bps,processor_estimate,reversed,state,created FROM desk_web_orders WHERE seller=$1"),
    revenue:await mine("SELECT currency,creator_minor,booked,commission_bps,sale_day FROM desk_revenue r JOIN desk_offers o ON o.id=r.offer WHERE creator=$1")};
}

export function workspaceRoutes(app:Express,pool:Pool,who:(r:Request)=>string,owner:(a:string)=>Promise<boolean>,
  limit:RequestHandler,bundle:string,store:AppleStore){
  app.use(base,limit,async(req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(!(await pool.query("SELECT FROM identities WHERE account_id=$1 LIMIT 1",[who(req)])).rowCount){res.sendStatus(403);return}
    next();
  });
  const guarded=(fn:(req:Request,db:PoolClient,a:string,admin:boolean)=>Promise<unknown>):RequestHandler=>async(req,res,next)=>{
    try{
      const a=who(req),admin=await owner(a);
      const value=await inTransaction(pool,async db=>{
        const active=(await db.query("SELECT stopped_at FROM accounts WHERE id=$1 FOR NO KEY UPDATE",[a])).rows[0];
        if(!active)throw new Rejected(403);
        if(active.stopped_at && req.method!=="GET" && !["consent","unshare","withdrawFlow","withdraw","receipt","revoke","leave","remove","destroy","report","block","manual","forgetFact"].includes(req.body?.action))throw new Rejected(409);
        await db.query("INSERT INTO desk_options(person) VALUES($1) ON CONFLICT DO NOTHING",[a]);
        return fn(req,db,a,admin);
      });
      if(Buffer.isBuffer(value))res.type("jpeg").send(value);
      else res.json(value??{ok:true});
    }catch(error){
      if(error instanceof Rejected || (error as {code?:string}).code==="23505")res.sendStatus(error instanceof Rejected?error.status:409);
      else next(error);
    }
  };
  app.get(base+"/start",guarded(async(_,db,a)=>{
    const settings=(await db.query("SELECT research,focus,topics,nickname,upkeep,background FROM desk_options WHERE person=$1",[a])).rows[0];
    const row=(await db.query(`SELECT count(*)::int answers,count(*) FILTER(WHERE m.rating)::int verified,
      (SELECT coalesce(sum(unread),0)::int FROM jobs WHERE account_id=$1) waiting
      FROM messages m JOIN conversations c ON m.conversation_id=c.id
      WHERE c.account_id=$1 AND m.role='assistant' AND m.created_at>=now()-interval '30 days'`,[a])).rows[0];
    return {settings,...row,trial:settings.research ? await assignment(db,a) : null};
  }));
  app.get(base,guarded((_,db,a,admin)=>summary(db,a,admin)));
  app.get(base+"/photo/:id",guarded(async(req,db,a,admin)=>{
    const data=await photo(db,a,String(req.params.id),admin);
    if(!data)throw new Rejected(404);
    return data;
  }));
  app.get(base+"/shop",guarded((_,db,a)=>catalogue(db,a)));
  app.post(base+"/shop/refresh",refreshPurchases(pool,who));
  app.post(base+"/shop/status",purchaseStatus(pool,who));
  app.post(base+"/shop/checkout",buySkill(pool,who));
  app.get(base+"/quote/:target",guarded((req,db,a)=>estimate(db,a,minor(req.params.target))));
  app.post(base+"/:group",guarded(async(req,db,a,admin)=>{
    const b:Data=req.body??{};
    switch(req.params.group) {
      case "event":return {logged:await logEvent(db,a,line(b.trial,40),line(b.event,20))};
      case "options":return options(db,a,b);
      case "project":return projectAction(db,a,b);
      case "library":return libraryAction(db,a,b,admin);
      case "market":
        if(b.action==="receipt"){
          if(!await receive(db,b.signed,bundle,a,store))throw new Rejected();
          return;
        }
        return marketAction(db,a,b,admin);
      default:throw new Rejected(404);
    }
  }));
}
