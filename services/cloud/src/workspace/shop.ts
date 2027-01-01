// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express, Request, RequestHandler } from "express";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import type { Identity } from "../identity";
import { checkout, syncOrder } from "./checkout";
import { storefront } from "./payments";
import { Rejected,uuid } from "./rooms";

const shop="/api/cloud/workspace/shop";
const cookieName="__Host-lukas-skill";
const cookieOptions={secure:true,httpOnly:true,sameSite:"lax" as const,path:"/"};
function sameShop(req:Request){
  const site=storefront();
  return !!site && req.get("X-Lukas-Shop")==="1" && req.get("sec-fetch-site")!=="cross-site" &&
    (req.method==="GET"||req.get("origin")===site.origin);
}
function cookie(req:Request){
  return /(?:^|;\s*)__Host-lukas-skill=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie??"")?.[1];
}
// Cookie authentication is opt-in only on these shop endpoints. Other cloud APIs still require a bearer.
export function shopToken(req:Request){
  const path=req.originalUrl.split("?")[0];
  const allowed=req.method==="GET"?path===shop:
    req.method==="POST" && [shop+"/checkout",shop+"/refresh",shop+"/status"].includes(path);
  return allowed && sameShop(req)?cookie(req):undefined;
}
export function shopSession(app:Express,identity:Identity,limit:RequestHandler){
  app.post(shop+"/session",limit,async(req,res)=>{
    if(!sameShop(req))return void res.sendStatus(403);
    const signed=await identity.withCode({email:req.body?.email,code:req.body?.code});
    res.cookie(cookieName,signed.token,{...cookieOptions,maxAge:12*60*60*1000});
    res.sendStatus(204);
  });
  app.post(shop+"/logout",limit,async(req,res)=>{
    if(!sameShop(req))return void res.sendStatus(403);
    const token=cookie(req);
    if(token)await identity.signOut(token);
    res.clearCookie(cookieName,cookieOptions);
    res.sendStatus(204);
  });
}

export function purchaseStatus(pool:Pool,who:(req:Request)=>string):RequestHandler{
  return async(req,res)=>{
    try{
      const buyer=who(req),id=uuid(req.body?.order);
      if(!storefront())return void res.sendStatus(404);
      const result=await syncOrder(pool,id,undefined,buyer);
      const row=(await pool.query(`SELECT w.id,w.seller_name AS seller,e.title,w.gross,w.reversed,w.state
        FROM desk_web_orders w JOIN desk_editions e ON w.edition=e.id
        WHERE w.id=$1 AND w.buyer=$2 AND w.provider='stripe'`,[id,buyer])).rows[0];
      if(!row)return void res.sendStatus(404);
      res.json({state:row.state,receipt:result.state==="paid"&&row.state==="paid"?row:null});
    }catch(error){res.sendStatus(error instanceof Rejected?error.status:503)}
  };
}

export function shopPages(app:Express,_pool:Pool,limit:RequestHandler){
  // Drop potential bank-return query parameters before rendering any third-party script.
  app.get("/skills/checkout/return",limit,(_req,res)=>{res.redirect(303,"/skills#return")});
  app.get("/skills",limit,(_req,res)=>{
    if(!storefront())return void res.sendStatus(404);
    const nonce=randomBytes(18).toString("base64");
    res.set({"Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}' https://js.stripe.com https://*.js.stripe.com; style-src 'unsafe-inline'; connect-src 'self' https://api.stripe.com https://*.stripe.com; frame-src https://*.js.stripe.com https://js.stripe.com https://hooks.stripe.com; img-src 'self' data: https://*.stripe.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
      "X-Robots-Tag":"noindex","Cross-Origin-Opener-Policy":"same-origin-allow-popups",
      "Referrer-Policy":"no-referrer"}).type("html").send(`<!doctype html>
<html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Skill-Marktplatz · L.U.K.A.S.</title>
<style nonce="${nonce}">
*{box-sizing:border-box}[hidden]{display:none!important}body{background:#101112;color:#f6f7f3;font:16px/1.5 system-ui;margin:0}
main{width:min(96%,54rem);margin:5vh auto;padding:1rem}header{display:flex;align-items:center;justify-content:space-between}
strong{color:#c7f781;letter-spacing:.1em}h1{font-size:clamp(2rem,7vw,3.8rem);line-height:1.04;letter-spacing:-.05em}
h2{font-size:1.3rem;line-height:1.25;margin:0}article,form,aside{border:1px solid #393b3e;background:#1a1b1d;color:inherit;border-radius:22px;padding:1.3rem;overflow-wrap:anywhere}
form,aside{width:min(100%,30rem)}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:1rem}
input,button{padding:.85rem 1rem;font:inherit;border-radius:1rem;border:none;margin:.4rem 0}input{width:100%;background:#27292b;color:inherit}
button{color:#111;font-weight:650;background:#c7f781;cursor:pointer}button:disabled{opacity:.6;cursor:auto}.quiet{background:#303236;color:inherit}
small,p{color:#c2c6cb}#status,#message{color:#c7f781}article{display:flex;flex-direction:column}article button{margin-top:auto}
#price{font-size:1.65rem;display:block;margin:1rem 0}#pay{width:100%;margin-top:1rem}
#card{margin-top:1rem}#receipt{margin-bottom:1.5rem;border-color:#587844}#receipt small{display:block}
</style>
<main><header><strong>L.U.K.A.S.</strong><button class="quiet" id="logout" hidden>Abmelden</button></header>
<h1>Skill-Marktplatz</h1>
<p>Einmal kaufen und mit demselben LUKAS-Konto auf deinen Geräten nutzen.</p>
<p role="status" id="status"></p>
<form id="signin" hidden><label>E-Mail deines LUKAS-Kontos<input id="mail" type="email" required autocomplete="email"></label>
<label id="challenge" hidden>Anmeldecode<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
<button id="go">Code anfordern</button></form>
<aside id="receipt" hidden aria-live="polite"><h2>Kauf bestätigt</h2><p id="receiptText"></p><small id="reference"></small></aside>
<div hidden id="list"><input id="filter" type="search" aria-label="Skills suchen" placeholder="Skill oder Anbieter suchen">
<button class="quiet" id="refresh">Käufe aktualisieren</button><section id="items"></section></div>
<aside id="detail" hidden><h2 id="title"></h2><p id="description"></p><p id="merchant"></p><b id="price"></b>
<p id="message" role="status"></p><div id="wallet"></div><div id="card"></div>
<button id="pay" disabled>Kaufen</button>
<small>Einmalzahlung über Stripe. Du brauchst kein Stripe-Konto. Deine Bank kann eine Bestätigung anfordern.</small>
<div><button class="quiet" id="close">Zurück</button></div></aside></main>
<script nonce="${nonce}">
"use strict";
const el=id=>document.getElementById(id),info=s=>el("status").textContent=s;
let offers=[],active=null,loader,epoch=0;
function pendingOrder(value){
  try{
    if(value===undefined)return sessionStorage.getItem("skill-order");
    if(value)sessionStorage.setItem("skill-order",value);
    else sessionStorage.removeItem("skill-order");
  }catch{return null}
}
const money=c=>(c/100).toLocaleString("de-DE",{style:"currency",currency:"EUR"});
async function api(path,body){
  const response=await fetch("/api/cloud/"+path,{method:body?"POST":"GET",credentials:"same-origin",redirect:"error",
    headers:{"Content-Type":"application/json","X-Lukas-Shop":"1"},body:body?JSON.stringify(body):undefined});
  if(!response.ok){
    if(response.status===401){if(active)leave();el("signin").hidden=false;el("logout").hidden=el("list").hidden=true;el("receipt").hidden=true;offers=[];el("items").replaceChildren()}
    throw Error(response.status===409?"Das Angebot oder der Zahlungsstatus hat sich geändert. Bitte aktualisieren.":response.status===401?"Bitte melde dich bei LUKAS an.":"Vorgang nicht möglich. Bitte versuche es später erneut.");
  }
  return response.status===204?{}:response.json();
}
function render(){
  const root=el("items");root.replaceChildren();
  for(const item of offers){
    if(!(item.title+" "+item.summary+" "+item.seller).toLowerCase().includes(el("filter").value.toLowerCase()))continue;
    const card=document.createElement("article");
    for(const [tag,value] of [["h2",item.title],["small",item.seller],["p",item.summary]]){
      const node=document.createElement(tag);node.textContent=value;card.append(node);
    }
    const button=document.createElement("button");button.disabled=item.owned;
    button.textContent=item.owned?"In deiner Bibliothek":"Ansehen · "+money(item.gross);
    button.onclick=()=>begin(item);card.append(button);root.append(card);
  }
  if(!root.childElementCount)root.textContent="Keine passenden Angebote.";
}
const shop="workspace/shop";
async function refresh(reconcile=false){
  const revision=++epoch;
  try{
    if(reconcile===true)await api(shop+"/refresh",{});
    const rows=await api(shop);
    if(revision!==epoch||active)return;
    offers=rows;render();info("");
    el("signin").hidden=true;el("logout").hidden=el("list").hidden=false;
  }catch(e){if(revision===epoch)info(e.message)}
}
el("signin").onsubmit=async e=>{
  e.preventDefault();el("go").disabled=true;
  const email=el("mail").value.trim();
  try{
    if(el("challenge").hidden){
      await api("sign-in/email",{email});el("mail").readOnly=true;el("challenge").hidden=false;
      el("code").required=true;el("go").textContent="Anmelden";el("code").focus();
    }else{
      await api(shop+"/session",{email,code:el("code").value});
      el("code").value=el("mail").value="";el("mail").readOnly=false;
      el("challenge").hidden=true;el("code").required=false;el("go").textContent="Code anfordern";
      await refresh(true);
    }
  }catch(e){info(e.message)}finally{el("go").disabled=false}
};
function loadStripe(){
  if(!loader)loader=new Promise((resolve,reject)=>{
    const script=document.createElement("script");script.src="https://js.stripe.com/endive/stripe.js";
    script.onload=()=>resolve(window.Stripe);
    script.onerror=()=>{loader=null;reject(Error("Zahlungsformular nicht erreichbar."))};
    document.head.append(script);
  });
  return loader;
}
function leave(){
  const session=active;active=null;
  session?.wallet?.destroy();session?.card?.destroy();
  el("detail").hidden=true;el("list").hidden=false;el("logout").disabled=false;
  el("wallet").replaceChildren();el("card").replaceChildren();el("pay").disabled=true;
}
function message(text){el("message").textContent=text}
async function receipt(id){
  const result=await api(shop+"/status",{order:id});
  if(!result.receipt)return result.state;
  const r=result.receipt;
  el("receiptText").textContent=r.title+" · "+r.seller+" · "+money(r.gross-r.reversed)+" · In LUKAS verfügbar";
  el("reference").textContent="Bestellung "+r.id;
  el("receipt").hidden=false;
  return "paid";
}
async function finish(session){
  leave();
  let state;
  try{state=await receipt(session.order)}catch{}
  await refresh();
  if(state==="paid"||state==="reversed"||state==="failed")pendingOrder(null);
  if(state==="failed"||state==="reversed")info("Diese Zahlung ist nicht mehr aktiv.");
  else if(state!=="paid")info("Bestätigung steht noch aus. Bitte aktualisiere deine Käufe, bevor du es erneut versuchst.");
}
async function confirm(session,event){
  if(active!==session||session.busy)return;
  session.busy=true;el("pay").disabled=el("close").disabled=true;message("Zahlung wird bestätigt …");
  try{
    const validation=await session.elements.submit();
    if(validation.error)throw Error(validation.error.message);
    pendingOrder(session.order);
    const result=await session.stripe.confirmPayment({elements:session.elements,
      confirmParams:{return_url:location.origin+"/skills/checkout/return"},redirect:"if_required"});
    if(result.error)throw Error(result.error.message);
    await finish(session);
  }catch(e){
    if(active!==session)return;
    event?.paymentFailed?.({reason:"fail"});
    message(e.message||"Bitte aktualisiere den Zahlungsstatus.");el("pay").disabled=!session.ready;
  }finally{session.busy=false;el("close").disabled=false}
}
async function begin(item){
  if(active)return;
  const session={busy:false,ready:false};active=session;epoch++;
  el("list").hidden=el("receipt").hidden=true;el("logout").disabled=true;
  el("title").textContent=item.title;el("description").textContent=item.summary;
  el("merchant").textContent="Anbieter · "+item.seller;el("price").textContent=money(item.gross);
  el("pay").textContent="Zahlungspflichtig kaufen · "+money(item.gross);
  el("detail").hidden=false;el("pay").disabled=true;info("");message("Zahlungsarten werden geladen …");
  try{
    const Stripe=await loadStripe();
    if(active!==session)return;
    const init=await api(shop+"/checkout",{edition:item.id,digest:item.digest});
    if(active!==session)return;
    if(init.gross!==item.gross)throw Error("Bitte lade den Preis neu.");
    session.order=init.order;
    session.stripe=Stripe(init.publishable,{stripeAccount:init.profile,locale:"de"});
    const elements=session.elements=session.stripe.elements({clientSecret:init.clientSecret,
      appearance:{theme:"night",variables:{colorPrimary:"#c7f781",colorBackground:"#27292b",borderRadius:"12px"}}});
    session.wallet=elements.create("expressCheckout",{paymentMethods:{
      applePay:"auto",googlePay:"auto",link:"never",amazonPay:"never",paypal:"never",klarna:"never"}});
    session.card=elements.create("payment",{wallets:{link:"never",applePay:"never",googlePay:"never"}});
    session.wallet.on("confirm",event=>confirm(session,event));
    session.card.on("ready",()=>{
      if(active!==session)return;
      session.ready=true;el("pay").disabled=session.busy;
      if(!session.busy)message(init.mode==="Sandbox"?"Testmodus · Keine echte Abbuchung":"");
    });
    session.card.on("loaderror",()=>{if(active===session)message("Kartenformular nicht erreichbar.")});
    session.wallet.mount("#wallet");session.card.mount("#card");
  }catch(e){if(active===session)message(e.message)}
}
el("refresh").onclick=async()=>{
  await refresh(true);
  const pending=pendingOrder();
  if(pending&&!active)try{if(await receipt(pending)==="paid")sessionStorage.removeItem("skill-order")}catch{}
};
el("filter").oninput=render;el("close").onclick=()=>{if(!active?.busy)leave()};
el("logout").onclick=async()=>{
  epoch++;
  try{await api(shop+"/logout",{});pendingOrder(null);location.replace("/skills")}
  catch(e){info(e.message)}
};
el("pay").onclick=()=>{if(active?.ready)confirm(active)};
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
if(location.hash==="#return"){
  history.replaceState(null,"","/skills");
  el("refresh").click();
}else refresh();
</script></html>`);
  });
}

export function buySkill(pool:Pool,who:(req:import("express").Request)=>string):RequestHandler{
  return async(req,res)=>{
    try{res.json(await checkout(pool,who(req),req.body?.edition,req.body?.digest))}
    catch(error){res.sendStatus(error instanceof Rejected?error.status:503)}
  };
}

export function refreshPurchases(pool:Pool,who:(req:import("express").Request)=>string):RequestHandler{
  return async(req,res)=>{
    const site=storefront();
    if(!site)return void res.sendStatus(404);
    const buyer=who(req);
    const result=await pool.query(`SELECT id FROM desk_web_orders WHERE buyer=$1 AND environment=$2
      AND provider='stripe' AND state='open' AND (polled IS NULL OR polled<now()-interval '1 minute') ORDER BY created LIMIT 3`,
      [buyer,site.mode]);
    await Promise.allSettled(result.rows.map(async({id})=>{
      const claim=await pool.query(`UPDATE desk_web_orders SET polled=now() WHERE id=$1 AND buyer=$2
        AND state='open' AND (polled IS NULL OR polled<now()-interval '1 minute')`,[id,buyer]);
      if(claim.rowCount)await syncOrder(pool,id,undefined,buyer);
    }));
    res.json({ok:true});
  };
}
