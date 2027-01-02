// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// ADMIN_DATABASE_URL must point to a disposable local PostgreSQL installation.
// node --import tsx --test services/cloud/chat-meter.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {disposable} from "./pool-scenarios.mjs";
import {openDb} from "./src/db.ts";
import {hold} from "./src/plans.ts";
import {dispatchChatModel,recoverChatHolds} from "./src/chat-meter.ts";
import {finish} from "./src/settlement.ts";
import {ledgerDifference,reconcile} from "./src/pool-reconciliation.ts";

test("chat takeover preserves ambiguous costs, drops unused holds and settles late evidence once",
  {skip:!process.env.ADMIN_DATABASE_URL},async()=>{
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(new URL(process.env.ADMIN_DATABASE_URL).hostname));
    await disposable({openDb},async(_,db,second)=>{
      const account=randomUUID(),holder=randomUUID(),id=randomUUID();
      const query=async(sql,v)=>(await db.query(sql,v)).rows;
      await query("INSERT INTO accounts(id) VALUES($1)",[account]);
      await query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,
        signed_at,first_paid_at,paid_from,paid_until,paid_transaction)
        VALUES($1,'1','test','pro','Production',now()+interval '31 days',now(),
          now()-interval '1 day',now()-interval '1 day',now()+interval '31 days','1')`,[account]);
      const [{id:conversation}]=await query("INSERT INTO conversations(account_id,title) VALUES($1,'test') RETURNING id",[account]);
      const [{id:question}]=await query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'user','test') RETURNING id",[conversation]);
      await query(`INSERT INTO active_chats(conversation_id,account_id,question_id,turn_key,holder,options)
        VALUES($1,$2,$3,$4,$5,'{}')`,[conversation,account,question,id,holder]);
      const ticket={account,conversation,holder,id};
      const take=()=>hold(db,account,new Map(),1,{model:"test:model",pot:"instant",micros:800,chatHolder:holder,attemptKey:randomUUID()});
      const a=await take(),b=await take(),unused=await take();
      for(const h of [a,b])await dispatchChatModel(db,ticket,h.id);
      await recoverChatHolds(second);
      const initial=await query("SELECT id,quota_id FROM charges WHERE held AND account_id=$1",[account]);
      assert.equal(initial.length,3);
      assert.ok(initial[0].quota_id);
      await query("UPDATE active_chats SET holder=$1",[randomUUID()]);
      await assert.rejects(dispatchChatModel(second,ticket,unused.id));
      await assert.rejects(take());
      await Promise.all([recoverChatHolds(db),recoverChatHolds(second)]);
      assert.equal((await query("SELECT 1 FROM charges WHERE held OR account_id IS NOT NULL OR quota_id IS NOT NULL")).length,0);
      assert.equal((await query("SELECT sum(micros) AS n FROM charges WHERE estimated"))[0].n,"1600");
      assert.equal((await query("SELECT actual FROM pool_receipts WHERE reservation=$1",[unused.id]))[0].actual,"0");
      const items=[{model:"test:model",pot:"instant",micros:75,input:10,output:1,cached:0,paid:true}];
      await Promise.all([a.replace(items),finish(second,a.id,{items})]);
      const line={charge:b.id,previous:800,actual:25};
      await reconcile(db,"invoice-1",line);
      await reconcile(second,"invoice-1",line);
      await recoverChatHolds(db);
      const [{amount,n}]=await query(`SELECT sum(micros) AS amount,count(*) AS n FROM charges
        WHERE NOT held AND NOT estimated AND account_id=$1 AND quota_id=$2`,[account,initial[0].quota_id]);
      assert.equal(amount,"100");
      assert.equal(n,"2");
      const [{month}]=await query("SELECT to_char(min(at) AT TIME ZONE 'UTC','YYYY-MM-01') AS month FROM charges");
      assert.equal(await ledgerDifference(second,month),0);
    });
  });
