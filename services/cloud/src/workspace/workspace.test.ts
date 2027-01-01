// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { creatorPart, productID } from "./store";
import { prepareStatement } from "./settlement";
import { day, rate, regularFrom, webAmounts, webPrice, preview } from "./pricing";
import { confirmPayment } from "./payments";
import { graph } from "./library";

test("historical split is cumulative, reversible and conserves minor units",()=>{
  for (const n of [0n,1n,4n,5n,10n,99n,100n,10001n,999999999n]){
    assert.equal(creatorPart(-n,1000),-creatorPart(n,1000));
    assert.equal(creatorPart(n,1000)+(n-creatorPart(n,1000)),n);
    assert.ok(creatorPart(n,1000)*10n>=n*9n-5n && creatorPart(n,1000)*10n<=n*9n+5n);
  }
  assert.equal(creatorPart(1000n,1000),900n);
  assert.equal(creatorPart(999n,1000)-creatorPart(1000n,1000),-1n);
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

test("global six-month anniversary clamps the day in UTC",()=>{
  assert.equal(regularFrom("2027-08-31"),"2028-02-29");
  assert.equal(regularFrom("2028-08-31"),"2029-02-28");
  assert.equal(rate("2027-01-01","2027-06-30"),0);
  assert.equal(rate("2027-01-01","2027-07-01"),300);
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
  assert.equal(q.current.web.gross,10178);
  assert.equal(q.current.web.platform,0);
  assert.equal(q.regular.web.gross,10497);
  for(const bps of [0,300])for(const amount of [1,100,104,999,10000,998765]){
    const p=webPrice(amount,bps,costs);
    assert.ok(p.creator>=amount);
    if(p.gross>100)assert.ok(webAmounts(p.gross-1,bps,costs).creator<amount);
  }
  assert.throws(()=>webPrice(0,0,costs));
  assert.throws(()=>webPrice(100,300,{bps:-1,fixed:0}));
});
test("verified remote payment must match the order, currency, profile, environment and amount",()=>{
  const order={id:"one",seller:"seller",profile:"pfl_one",gross:10000,platform:300,
    environment:"Production",payment:"tr_A",provider:"mollie"};
  const p={id:"tr_A",profileId:"pfl_one",metadata:{order:"one"},mode:"live",status:"paid",amount:{currency:"EUR",value:"100.00"}};
  assert.deepEqual(confirmPayment(order,p),{state:"paid",reversed:0});
  assert.equal(confirmPayment(order,{...p,status:"authorized"}).state,"open");
  assert.equal(confirmPayment(order,{...p,amountChargedBack:p.amount}).state,"reversed");
  for(const change of [{mode:"test"},{profileId:"pfl_two"},{metadata:{order:"two"}},{id:"tr_B"},
    {amount:{currency:"USD",value:"100.00"}},{amount:{currency:"EUR",value:"10.00"}},
    {amountRefunded:p.amount,amountChargedBack:p.amount}])assert.throws(()=>confirmPayment(order,{...p,...change}));
});
