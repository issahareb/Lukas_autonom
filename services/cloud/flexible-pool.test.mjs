// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { disposable, subject } from "./pool-scenarios.mjs";

// Synthetic only, two clients against the existing disposable DB harness.
test("Pro can borrow idle protection but concurrent holds cannot double-spend it",
  {skip:!process.env.ADMIN_DATABASE_URL}, async()=>subject(undefined,m=>disposable(m,async(api,db,second)=>{
    const ids=Array.from({length:10},()=>randomUUID());
    for(const [i,id] of ids.entries()){
      await db.query("INSERT INTO accounts(id) VALUES($1)",[id]);
      await db.query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,
        signed_at,first_paid_at,paid_from,paid_until,paid_transaction,renews)
        VALUES($1,$2,'test','pro','Production',now()+interval '1 day',now(),
          now()-interval '30 days',now()-interval '30 days',now()+interval '1 day',$2,true)`,[id,String(i+1)]);
    }
    const take=(client,id,micros)=>api.hold(client,id,new Map(),1,{model:"fixture",pot:"strong",micros});
    for(let i=0;i<9;i++){
      const cost=i<6?2000000:6000000;
      const hold=await take(db,ids[i],cost);
      assert.ok(hold);
      await hold.settle(cost);
    }
    const account=ids[9];
    const concurrent=await Promise.all([db,second].map(client=>take(client,account,18000000)));
    assert.equal(concurrent.filter(Boolean).length,1);
    await concurrent.find(Boolean).settle(0);
    const funded=await take(db,account,33110000);
    assert.ok(funded);
    await funded.settle(33110000);
    const summary=await api.budgetSummary(db,account);
    assert.equal(summary.customers,10);
    assert.equal(summary.spendableEUR,72);
    assert.equal(summary.bufferEUR,8);
    assert.equal(summary.serviceBoundEUR,63.11);
    assert.equal(await take(second,account,3000000),undefined);
  })));
