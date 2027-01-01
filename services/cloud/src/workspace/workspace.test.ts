// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { creatorPart, productID, storeMode } from "./store";
import { prepareStatement } from "./settlement";
import { graph } from "./library";

test("split is cumulative, reversible and conserves minor units",()=>{
  for (const n of [0n,1n,4n,5n,10n,99n,100n,10001n,999999999n]){
    assert.equal(creatorPart(-n),-creatorPart(n));
    assert.equal(creatorPart(n)+(n-creatorPart(n)),n);
    assert.ok(creatorPart(n)*100n>=n*95n-50n && creatorPart(n)*100n<=n*95n+50n);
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
