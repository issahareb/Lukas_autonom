// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesWebsiteAnalyticsMessages as localizedCopy } from "../locales/de";
import { Router, text, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { EventEmitter } from 'node:events';
import { pool } from '@workspace/db';
import { sameToken } from '../middlewares/safeguards';
import { clientIp } from '../lib/client-ip';
import { websiteBatch } from '../lib/website-event-schema';
import { websiteBreakdown, BREAKDOWN_DAYS } from '../lib/website-breakdown';
import { connectWebsite, connectedWebsites, disconnectWebsite, lastEvents, originBelongs, sendsEventsHere, websiteByKey, websiteDomain } from '../lib/connected-websites';
import { writeTokenFor, websiteList, ownWebsites, readExternalAnalytics } from '../lib/websites';
import { libWebsitesMessages as websitesCopy } from '../locales/de';
import { libWebsitesMessages as websitesEnglish } from '../locales/en';

const router=Router(), changes=new EventEmitter();changes.setMaxListeners(100);
let retentionAt=0;

/*
 * Numbers from connected websites come straight from visitors' browsers. Their key is public, so
 * these limits keep a loop or a stranger from filling the database.
 */
const DAILY_EVENTS=50_000;
const today=new Map<string,{day:string;n:number}>();
function withinDailyLimit(site:string,events:number){
  const day=new Date().toISOString().slice(0,10),known=today.get(site);
  const n=(known?.day===day?known.n:0)+events;
  if(n>DAILY_EVENTS)return false;
  today.set(site,{day,n});return true;
}

function parseEvents(req:Request,res:Response,next:NextFunction){
  if(typeof req.body==='string')try{req.body=JSON.parse(req.body)}catch{return void res.status(400).json({error:'Invalid events'})}
  next();
}
const publicKey=(body:unknown)=>body&&typeof body==='object'?(body as {key?:unknown}).key:undefined;
// A website's own server reports many visitors from one address and shows its secret token instead.
const browserLimit=rateLimit({
  windowMs:60_000,limit:120,keyGenerator:clientIp,skip:req=>publicKey(req.body)===undefined,
  standardHeaders:'draft-7',legacyHeaders:false,handler:(_req,res)=>{res.status(429).end()},
});

// text/plain needs no separate permission request from the browser and still arrives when a page closes.
router.post("/public/website-events",text({type:'text/plain',limit:'48kb'}),parseEvents,browserLimit,async(req,res)=>{
  let body:unknown=req.body;
  const key=publicKey(body);
  let connected:string|undefined;
  if(key!==undefined){
    try{
      const website=await websiteByKey(key);
      if(!website||!originBelongs(req.get('origin'),website.domain))return void res.status(403).end();
      connected=website.domain;
      body={...(body as object),site:connected};
    }catch{return void res.status(503).json({error:'Storage unavailable'})}
  }
  const parsed=websiteBatch.safeParse(body);
  if(!parsed.success)return void res.status(400).json({error:'Invalid events'});
  const b=parsed.data;
  if(!connected){
    const expected=writeTokenFor(b.site);
    if(!expected||!sameToken(req.get('x-activity-token'),expected))return void res.status(401).end();
  }
  if(b.events.some(e=>e.at<Date.now()-86400000||e.at>Date.now()+60000))return void res.status(400).end();
  if(connected&&!withinDailyLimit(connected,b.events.length))return void res.status(429).end();
  try{
    const values:unknown[]=[];
    const rows=b.events.map(e=>{const n=values.length;values.push(b.site,e.id,b.session,b.page,b.path,e.event,new Date(e.at),JSON.stringify(e.data));return '('+Array.from({length:8},(_,i)=>'$'+(n+i+1)).join(',')+')'});
    const result=await pool.query('INSERT INTO lukas_website_events (site,id,session,page,path,event,occurred_at,data) VALUES '+rows.join(',')+' ON CONFLICT (site,id) DO NOTHING',values);
    if(result.rowCount)changes.emit('change',b.site);
    if(Date.now()-retentionAt>3600000){retentionAt=Date.now();void pool.query("DELETE FROM lukas_website_events WHERE received_at < now()-interval '90 days'").catch(()=>{retentionAt=0})}
    res.status(202).json({accepted:result.rowCount});
  }catch{res.status(503).json({error:'Storage unavailable'})}
});

router.get("/lukas/websites/stream",(req,res)=>{
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});res.flushHeaders();
  const send=(site:string)=>res.write('data: '+JSON.stringify({site})+'\n\n');send('connected');changes.on('change',send);
  const timer=setInterval(()=>res.write(': keepalive\n\n'),15000);
  req.on('close',()=>{clearInterval(timer);changes.off('change',send)});
});

const copyFor=(req:Request)=>req.body?.sprache==='en'||(req.body?.sprache===undefined&&req.acceptsLanguages('de','en')==='en')?websitesEnglish:websitesCopy;
router.get("/lukas/websites",async(_req,res)=>{
  res.set('Cache-Control','no-store');
  try{
    const connected=await connectedWebsites();
    const own=[...ownWebsites().map(w=>w.domain),...connected.map(w=>w.domain)];
    const last=await lastEvents(own);
    const all=[...websiteList(),...connected.map(w=>({domain:w.domain,art:'eigen' as const,id:w.id,schluessel:w.key}))];
    res.json({websites:all.map(w=>({...w,...(w.art==='eigen'?{letzteDaten:last.get(w.domain)?.toISOString()??null}:{})}))});
  }catch{
    // The websites from the host's settings are known without the database.
    res.json({websites:websiteList()});
  }
});
router.post("/lukas/websites",async(req:Request,res:Response)=>{
  const copy=copyFor(req),domain=websiteDomain(req.body?.domain);
  if(!domain)return void res.status(400).json({error:copy.invalidDomain});
  try{
    const added=await connectWebsite(domain);
    if(added==='known')return void res.status(409).json({error:copy.alreadyConnected});
    if(added==='full')return void res.status(409).json({error:copy.tooMany});
    res.status(201).json({domain:added.domain,art:'eigen',id:added.id,schluessel:added.key,letzteDaten:null});
  }catch{res.status(503).json({error:copy.notStored})}
});
router.delete("/lukas/websites/:id",async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1||id>2147483647)return void res.status(400).end();
  try{
    if(!await disconnectWebsite(id))return void res.status(404).json({error:copyFor(req).notFound});
    res.status(204).end();
  }catch{res.status(503).json({error:copyFor(req).notStored})}
});

router.get("/lukas/websites/extern/analytics",async(req,res)=>{
  const days=Number(req.query.days||30);
  try{res.set('Cache-Control','no-store');res.json(await readExternalAnalytics(String(req.query.site||''),days))}
  catch(error){res.status(503).json({error:error instanceof Error?error.message:localizedCopy.measuredValuesCouldNotLoaded})}
});

router.get("/lukas/websites/analytics",async(req,res)=>{
  const days=Number(req.query.days||7);
  res.set('Cache-Control','no-store');
  try{
    const site=String(req.query.site||ownWebsites()[0]?.domain||'');
    if(!BREAKDOWN_DAYS.includes(days)||!await sendsEventsHere(site))return void res.status(400).end();
    res.json(await websiteBreakdown(site,days));
  }catch{res.status(503).json({error:'Analytics unavailable'})}
});
export default router;
