// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { acceptsSignal, armFor, productTrial } from "./product-trials";

test("a single known experiment needs an explicit switch and no pricing trial",()=>{
  for(const name of ["","all","progress-v1,followup-v1","toString","__proto__","onboarding-v2"])
    assert.equal(productTrial(name,""),undefined);
  for(const name of ["onboarding-v1","progress-v1","followup-v1"]){
    assert.equal(productTrial(name,""),name);
    assert.equal(productTrial(name,"timing-v1"),undefined);
  }
});

const ticket="d7dc88e2-e057-48bb-8e56-5a690f4958dc";
test("assignment is stable for an account across devices, builds and renewals",()=>{
  for(const trial of ["onboarding-v1","progress-v1","followup-v1"] as const){
    const arm=armFor(ticket,trial);
    assert.ok(arm==="A"||arm==="B");
    assert.equal(armFor(ticket.toUpperCase(),trial),arm);
    const arms=new Set(Array.from({length:64},(_,i)=>armFor(ticket.slice(0,-2)+i.toString(16).padStart(2,"0"),trial)));
    assert.equal(arms.size,2);
  }
});

test("signals are specific to the study and have no extensible payload",()=>{
  const signal={ticket,trial:"followup-v1",event:"inserted"};
  assert.ok(acceptsSignal("followup-v1",signal));
  assert.ok(acceptsSignal("progress-v1",{ticket,trial:"progress-v1",event:"stopRequested"}));
  assert.ok(acceptsSignal("onboarding-v1",{ticket,trial:"onboarding-v1",event:"draftOpened"}));
  assert.equal(acceptsSignal("progress-v1",signal),false);
  for(const data of [null, [], 0, "inserted", {}, {...signal,event:"draftOpened"}, {...signal,ticket:""},
    {...signal,text:"private"}, {...signal,arm:"B"}, {...signal,account:ticket}, {...signal,event:["inserted"]}])
    assert.equal(acceptsSignal("followup-v1",data),false);
});
