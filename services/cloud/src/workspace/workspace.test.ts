// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { creatorPart, productID } from "./store";
import { prepareStatement } from "./settlement";
import { graph } from "./library";

test("split is cumulative, reversible and conserves minor units",()=>{
  for (const n of [0n,1n,4n,5n,10n,99n,100n,10001n,999999999n]){
    assert.equal(creatorPart(-n),-creatorPart(n));
    assert.equal(creatorPart(n)+(n-creatorPart(n)),n);
    assert.ok(creatorPart(n)*10n>=n*9n-5n && creatorPart(n)*10n<=n*9n+5n);
  }
  assert.equal(creatorPart(1000n),900n);
  assert.equal(creatorPart(999n)-creatorPart(1000n),-1n);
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
