// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express, RequestHandler } from "express";
import { urlencoded } from "express";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { checkout, syncOrder } from "./checkout";
import { storefront } from "./payments";
import { Rejected } from "./rooms";

// Serve on the cloud origin. Keep the bearer in memory and render all seller text as text nodes.
export function shopPages(app:Express,pool:Pool,limit:RequestHandler){
  app.post("/skills/events/:id",limit,urlencoded({extended:false,limit:"2kb",parameterLimit:5}),async(req,res)=>{
    try{
      if(typeof req.body?.id!=="string")return void res.sendStatus(400);
      await syncOrder(pool,String(req.params.id),req.body.id);
      res.sendStatus(200);
    }catch(error){res.sendStatus(error instanceof Rejected?error.status:503)}
  });
  app.get(["/skills","/skills/checkout/return"],limit,(req,res)=>{
    if(!storefront())return void res.sendStatus(404);
    const nonce=randomBytes(18).toString("base64");
    res.set({"Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
      "X-Robots-Tag":"noindex","Cross-Origin-Opener-Policy":"same-origin"}).type("html").send(`<!doctype html>
<html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Skill-Marktplatz · L.U.K.A.S.</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{background:#101112;color:#f6f7f3;font:16px/1.5 system-ui;margin:0}
main{width:min(94%,52rem);margin:6vh auto;padding:1rem}header{display:flex;align-items:center;justify-content:space-between}
strong{color:#c7f781;letter-spacing:.1em}h1{font-size:clamp(2rem,7vw,3.8rem);line-height:1.04;letter-spacing:-.05em}
h2{font-size:1.3rem;margin:0}article,form,dialog{border:1px solid #393b3e;background:#1a1b1d;color:inherit;border-radius:22px;padding:1.4rem;overflow-wrap:anywhere}
dialog,form{width:min(100%,26rem)}dialog::backdrop{background:#000b}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:1rem}
input,button{padding:.85rem 1rem;font:inherit;border-radius:1rem;border:none;margin:.4rem 0}input{width:100%;background:#27292b;color:inherit}
button{color:#111;font-weight:650;background:#c7f781;cursor:pointer}button:disabled{opacity:.6;cursor:auto}.quiet{background:#303236;color:inherit}
small,p{color:#c2c6cb}#status{color:#c7f781}article{display:flex;flex-direction:column}article button{margin-top:auto}
</style>
<main><header><strong>L.U.K.A.S.</strong><button class="quiet" id="logout" hidden>Abmelden</button></header>
<h1>Skill-Marktplatz</h1>
<p>Einmal kaufen und mit demselben LUKAS-Konto auf deinen Geräten nutzen.</p>
<p role="status" id="status">${req.path.endsWith("/return")?"Der Zahlungsdienst bestätigt den Status separat. Öffne deine Skills in LUKAS oder melde dich erneut an.":""}</p>
<form id="signin"><label>E-Mail deines LUKAS-Kontos<input id="mail" type="email" required autocomplete="email"></label>
<label id="challenge" hidden>Anmeldecode<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
<button id="go">Code anfordern</button></form>
<div hidden id="list"><input id="filter" type="search" aria-label="Skills suchen" placeholder="Skill oder Anbieter suchen">
<button class="quiet" id="refresh">Käufe aktualisieren</button><section id="items"></section></div>
<dialog id="detail"><h2 id="title"></h2><p id="description"></p><p id="merchant"></p><b id="price"></b>
<p>Die verfügbaren Zahlungsarten erscheinen im nächsten Schritt. Je nach Gerät und Anbieter sind Apple Pay, Google Pay, Karten oder weitere Methoden verfügbar.</p>
<button id="pay">Weiter zur Zahlung</button> <button class="quiet" id="close">Zurück</button></dialog></main>
<script nonce="${nonce}">
"use strict";
const el=id=>document.getElementById(id),info=s=>el("status").textContent=s;
let token="",offers=[],chosen,epoch=0;
const money=c=>(c/100).toLocaleString("de-DE",{style:"currency",currency:"EUR"});
async function api(path,body){
  const response=await fetch("/api/cloud/"+path,{method:body?"POST":"GET",credentials:"omit",redirect:"error",
    headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:body?JSON.stringify(body):undefined});
  if(!response.ok)throw Error(response.status===409?"Angebot geändert oder Bestellung schon offen. Bitte aktualisieren.":"Vorgang nicht möglich. Bitte versuche es später erneut.");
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
    button.onclick=()=>{chosen=item;el("title").textContent=item.title;el("description").textContent=item.summary;
      el("merchant").textContent="Anbieter · "+item.seller;el("price").textContent="Einmalig "+money(item.gross);
      el("detail").showModal()};
    card.append(button);root.append(card);
  }
  if(!root.childElementCount)root.textContent="Keine passenden Angebote.";
}
async function refresh(reconcile=false){
  const current=epoch;
  try{
    if(reconcile===true)await api("workspace/shop/refresh",{});
    const rows=await api("workspace/shop");
    if(current!==epoch)return;
    offers=rows;render();info("");
  }catch(e){if(current===epoch)info(e.message)}
}
el("signin").onsubmit=async e=>{
  e.preventDefault();el("go").disabled=true;
  const email=el("mail").value.trim();
  try{
    if(el("challenge").hidden){
      await api("sign-in/email",{email});el("mail").readOnly=true;el("challenge").hidden=false;
      el("code").required=true;el("go").textContent="Anmelden";el("code").focus();
    }else{
      const data=await api("sign-in/code",{email,code:el("code").value});
      if(!data.token)throw Error("Anmeldung fehlgeschlagen.");
      token=data.token;el("code").value="";el("signin").hidden=true;el("list").hidden=el("logout").hidden=false;await refresh(true);
    }
  }catch(e){info(e.message)}finally{el("go").disabled=false}
};
el("refresh").onclick=()=>refresh(true);el("filter").oninput=render;el("close").onclick=()=>el("detail").close();
el("logout").onclick=async()=>{epoch++;try{await api("sign-out",{})}finally{token="";location.replace("/skills")}};
el("pay").onclick=async()=>{
  el("pay").disabled=true;
  try{const result=await api("workspace/shop/checkout",{edition:chosen.id,digest:chosen.digest});location.assign(result.url)}
  catch(e){el("detail").close();info(e.message);el("pay").disabled=false}
};
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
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
      AND state='open' AND (polled IS NULL OR polled<now()-interval '1 minute') ORDER BY created LIMIT 3`,
      [buyer,site.mode]);
    await Promise.allSettled(result.rows.map(async({id})=>{
      const claim=await pool.query(`UPDATE desk_web_orders SET polled=now() WHERE id=$1 AND buyer=$2
        AND state='open' AND (polled IS NULL OR polled<now()-interval '1 minute')`,[id,buyer]);
      if(claim.rowCount)await syncOrder(pool,id,undefined,buyer);
    }));
    res.json({ok:true});
  };
}
