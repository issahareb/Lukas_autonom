// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { authorizeComputer, delegate, revoke } from "./computer-delegation";
import { digest, randomToken } from "./secrets";

// An in-memory query double. No production service or provider.
function fixture() {
  const turn=randomUUID(), link=randomUUID(), account=randomUUID(), session=randomToken();
  let proof="", claimed=false, live=true, queries=0;
  const pool={query:async(sql:string,v:string[])=>{
    queries++;
    if(sql.includes("INSERT INTO computer_delegations")) {
      assert.equal(v[3],digest(session)); assert.equal(v[4],account);
      proof=v[5]!;
      return {rowCount:1};
    }
    if(sql.includes("SET expires_at=now() WHERE session_digest")) {
      if(v[0]===digest(session) && v[1]===link) live=false;
      return {};
    }
    assert.match(sql,/s\.account_id=d\.account_id/);
    assert.match(sql,/s\.expires_at>now\(\)/);
    assert.match(sql,/d\.expires_at>now\(\)/);
    assert.match(sql,/a\.stopped_at IS NULL/);
    assert.match(sql,/a\.guest_left IS NULL/);
    if(!live || v[0]!==turn || Number(v[1])!==9 || v[2]!==proof) return {rows:[]};
    if(sql.includes("claimed=true")) {
      assert.match(sql,/NOT d\.claimed/);
      if(claimed) return {rows:[]};
      proof=v[3]!; claimed=true;
    } else if(!claimed) return {rows:[]};
    if(sql.includes("SET expires_at=now()")) live=false;
    return {rows:[{account_id:account,link_id:link}]};
  }} as unknown as pg.Pool;
  return {pool, session, account, link, scope:{turn,conversation:9}, expire:()=>{live=false;}, count:()=>queries};
}

test("only one claim, no account substitution, cross-turn replay or session reuse",async()=>{
  const {pool,session,account,link,scope}=fixture();
  const {ticket}=await delegate(pool,session,account,{...scope,link});
  const claim={...scope,action:"claim"}, run={...scope,action:"run"};
  await assert.rejects(authorizeComputer(pool,ticket,run));
  const {lease}=await authorizeComputer(pool,ticket,claim);
  await assert.rejects(authorizeComputer(pool,ticket,claim));
  await assert.rejects(authorizeComputer(pool,session,run));
  await assert.rejects(authorizeComputer(pool,lease,{...run,account}));
  await assert.rejects(authorizeComputer(pool,lease,{...run,conversation:8}));
  await assert.rejects(authorizeComputer(pool,lease,{...run,turn:randomUUID()}));
  const grant=await authorizeComputer(pool,lease,run);
  assert.equal(grant.account,account);
  assert.equal(await grant.active!(),true);
  await revoke(pool,session,randomUUID());
  assert.equal(await grant.active!(),true);
  await revoke(pool,session,link);
  assert.equal(await grant.active!(),false);
  await assert.rejects(authorizeComputer(pool,lease,run));
});

test("expiration and closing invalidate an in-flight permission",async()=>{
  for(const close of [false,true]) {
    const {pool,session,account,link,scope,expire}=fixture();
    const {ticket}=await delegate(pool,session,account,{...scope,link});
    const {lease}=await authorizeComputer(pool,ticket,{...scope,action:"claim"});
    const grant=await authorizeComputer(pool,lease,{...scope,action:"run"});
    if(close) await authorizeComputer(pool,lease,{...scope,action:"close"});
    else expire();
    assert.equal(await grant.active!(),false);
  }
});

test("malformed scope never reaches storage",async()=>{
  const {pool,session,account,scope,link,count}=fixture();
  await assert.rejects(delegate(pool,session,account,{...scope,link,account}));
  await assert.rejects(delegate(pool,session,account,{...scope,link,conversation:-1}));
  await assert.rejects(authorizeComputer(pool,session,{...scope,action:"wipe"}));
  assert.equal(count(),0);
});
