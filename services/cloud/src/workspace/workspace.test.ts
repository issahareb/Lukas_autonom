// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { creatorPart, productID, storeMode } from "./store";
import { prepareStatement } from "./settlement";
import { day, rate, regularFrom, webAmounts, webPrice, preview } from "./pricing";
import { confirmPayment, intentParams } from "./payments";
import { createHmac } from "node:crypto";
import { signedEvent } from "./stripe-events";
import { shopToken } from "./shop";
import { graph } from "./library";

test("historical split is cumulative, reversible and conserves minor units",()=>{
  for (const n of [0n,1n,4n,5n,10n,99n,100n,10001n,999999999n]){
    assert.equal(creatorPart(-n),-creatorPart(n));
    assert.equal(creatorPart(n)+(n-creatorPart(n)),n);
    assert.ok(creatorPart(n)*100n>=n*95n-50n && creatorPart(n)*100n<=n*95n+50n);
    assert.equal(creatorPart(-n,1000),-creatorPart(n,1000));
    assert.equal(creatorPart(n,1000)+(n-creatorPart(n,1000)),n);
    assert.ok(creatorPart(n,1000)*10n>=n*9n-5n && creatorPart(n,1000)*10n<=n*9n+5n);
  }
  assert.equal(creatorPart(1000n),950n);
  assert.equal(creatorPart(10n),10n);
  assert.equal(creatorPart(11n),10n);
  assert.equal(creatorPart(20n),19n);
  let credited=0n;
  for(let n=1n;n<=100n;n++) credited+=creatorPart(n)-creatorPart(n-1n);
  assert.equal(credited,95n);
  assert.equal(creatorPart(0n)-credited,-95n);
  assert.equal(creatorPart(999n)-creatorPart(1000n),-1n);
  assert.equal(creatorPart(1000n,1000),900n);
  assert.equal(creatorPart(999n,1000)-creatorPart(1000n,1000),-1n);
});
test("sales stay off by default and with an unknown mode",t=>{
  const previous=process.env.LUKAS_SKILL_STORE;
  t.after(()=>{ if(previous===undefined)delete process.env.LUKAS_SKILL_STORE; else process.env.LUKAS_SKILL_STORE=previous; });
  delete process.env.LUKAS_SKILL_STORE;
  assert.equal(storeMode(),"off");
  process.env.LUKAS_SKILL_STORE="on";
  assert.equal(storeMode(),"off");
});
test("subscriptions cannot be used as skill products",()=>{
  assert.equal(productID.test("digital.hareb.lukas.pro.month"),false);
  assert.equal(productID.test("digital.hareb.lukas.skill.example"),true);
});
test("corrections have their own immutable line references",()=>{
  const entry={product:"digital.hareb.lukas.skill.example",line:"1",currency:"EUR",netMinor:"-30"};
  const book={report:"dec",period:"2026-12",rows:[entry]};
  assert.equal(prepareStatement(book)[0].net,-30n);
  assert.throws(()=>prepareStatement({...book,rows:[entry,entry]}));
  assert.throws(()=>prepareStatement({...book,rows:[{...entry,netMinor:"0.20"}]}));
});
test("a submitted workflow is declarative, bounded and acyclic",()=>{
  assert.throws(()=>graph([{kind:"branch",text:"stop",jump:1}]));
  assert.throws(()=>graph([{kind:"exec",text:"other"}]));
  assert.throws(()=>graph(new Array(31).fill({kind:"draft",text:"ok"})));
  assert.deepEqual(graph([{kind:"table",text:"Totals",unknown:"discard"}]),[{kind:"table",text:"Totals",jump:2}]);
});

test("commission applies from launch including month ends",()=>{
  assert.equal(regularFrom("2027-08-31"),"2027-08-31");
  assert.equal(regularFrom("2028-08-31"),"2028-08-31");
  assert.equal(rate("2027-01-01","2027-06-30"),500);
  assert.equal(rate("2027-01-01","2027-07-01"),500);
  assert.throws(()=>rate("2027-01-01","2026-12-31"));
  assert.throws(()=>day("2027-02-29"));
  assert.throws(()=>day("2027-01-01T00:00:00Z"));
  assert.equal(creatorPart(10000n,0),10000n);
  assert.equal(creatorPart(10000n,300),9700n);
  assert.equal(creatorPart(-10000n,300),-9700n);
});
test("minimum cent price after separately rounded fees",()=>{
  const costs={bps:150,fixed:25};
  const q=preview(10000,"2027-01-01","2027-06-30",costs);
  assert.equal(q.current.web.gross,10722);
  assert.equal(q.current.web.platform,536);
  assert.equal(q.regular.web.gross,10722);
  for(const bps of [0,300,500])for(const amount of [1,100,104,999,10000,998765]){
    const p=webPrice(amount,bps,costs);
    assert.ok(p.creator>=amount);
    if(p.gross>100)assert.ok(webAmounts(p.gross-1,bps,costs).creator<amount);
  }
  assert.throws(()=>webPrice(0,0,costs));
  assert.throws(()=>webPrice(100,300,{bps:-1,fixed:0}));
});
const order={id:"one",seller:"seller",profile:"acct_one",gross:10000,platform:300,
  environment:"Production",payment:"pi_A",provider:"stripe"};
const charge={id:"ch_A",paid:true,captured:true,disputed:false,amount_captured:10000,amount_refunded:0,
  payment_intent:"pi_A",currency:"eur"};
const intent={id:"pi_A",object:"payment_intent",metadata:{order:"one",merchant:"acct_one",product:"lukas_skill"},
  capture_method:"automatic",payment_method_types:["card"],livemode:true,status:"succeeded",amount:10000,currency:"eur",
  amount_received:10000,application_fee_amount:300,latest_charge:charge};

test("only card and its native wallets, no Link, email or saved credentials",()=>{
  const params=intentParams(order);
  assert.deepEqual(params.getAll("payment_method_types[]"),["card"]);
  assert.equal(params.get("application_fee_amount"),"300");
  assert.equal(intentParams({...order,platform:0}).has("application_fee_amount"),false);
  for(const key of ["receipt_email","setup_future_usage","customer","automatic_payment_methods[enabled]"]){
    assert.equal(params.has(key),false);
  }
});
test("verified intent must match seller, scope, amount, fee and capture",()=>{
  assert.deepEqual(confirmPayment(order,intent),{state:"paid",reversed:0});
  assert.equal(confirmPayment(order,{...intent,status:"processing"}).state,"open");
  assert.equal(confirmPayment(order,{...intent,status:"canceled"}).state,"failed");
  for(const change of [{livemode:false},{metadata:{...intent.metadata,merchant:"acct_two"}},
    {metadata:{...intent.metadata,order:"two"}},{id:"pi_B"},{currency:"usd"},{amount_received:9999},
    {amount:1000},{application_fee_amount:310},{payment_method_types:["card","link"]},
    {latest_charge:{...charge,captured:false}},{latest_charge:{...charge,amount_refunded:10001}}])
    assert.throws(()=>confirmPayment(order,{...intent,...change}));
});
test("disputes and refunds use the latest authoritative charge, no additive webhook deltas",()=>{
  const disputed={...intent,latest_charge:{...charge,disputed:true}};
  const cases=(status:string)=>({has_more:false,data:[{charge:"ch_A",amount:10000,currency:"eur",status}]});
  assert.throws(()=>confirmPayment(order,disputed));
  assert.equal(confirmPayment(order,disputed,cases("lost")).state,"reversed");
  assert.equal(confirmPayment(order,disputed,cases("won")).state,"paid");
  assert.equal(confirmPayment(order,{...intent,latest_charge:{...charge,amount_refunded:10000}}).state,"reversed");
  assert.deepEqual(confirmPayment(order,{...intent,latest_charge:{...charge,amount_refunded:4500}}),{state:"paid",reversed:4500});
});
test("Stripe Connect webhook signature covers the unparsed body and timestamp",()=>{
  const body=Buffer.from('{"id":"evt_example"}'), secret="whsec_fixture",now=1800000000;
  const digest=createHmac("sha256",secret).update(String(now)+".").update(body).digest("hex");
  const header="t="+now+",v1="+"0".repeat(64)+",v1="+digest;
  assert.equal(signedEvent(body,header,secret,now).id,"evt_example");
  assert.throws(()=>signedEvent(Buffer.concat([body,Buffer.from(" ")]),header,secret,now));
  assert.throws(()=>signedEvent(body,header,secret,now+301));
  assert.throws(()=>signedEvent(body,header,secret,now-301));
  assert.throws(()=>signedEvent(body,header,"other",now));
});
test("shop cookie is not authentication for general cloud APIs",()=>{
  for(const originalUrl of ["/api/cloud/account","/api/cloud/workspace/shop/../market","/api/cloud/workspace/market"]){
    assert.equal(shopToken({originalUrl,method:"POST"} as any),undefined);
  }
});
