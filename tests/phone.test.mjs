// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import { application,decision,validId,PhoneRequests,phoneSchema } from "../services/cloud/src/phone-requests.ts";
import {randomUUID} from "node:crypto";
const input={country:"DE",area:"0201"};
const assignment={status:"assigned",number:"+12025550129",verified:true};
test("allow only request fields and bounded preferences",()=>{
  assert.equal(validId(randomUUID()),true);
  for(const id of [null,4,"","a".repeat(36),randomUUID()+"a","x"+randomUUID()])assert.equal(validId(id),false);
  for(const area of ["","0","12345678"])assert.deepEqual(application({...input,area}),{...input,area});
  for(const body of [null,1,"",{},[],{...input,account:"a"},{...input,status:"assigned"},
    ...["de","D","DEU","1A",1,null].map(country=>({...input,country})),
    ...[" ",123,null,"123456789","+49","abc"].map(area=>({...input,area}))])
    assert.equal(application(body),undefined);
});
test("manual decisions require a separate confirmation and E.164",()=>{
  assert.deepEqual(decision({status:"declined"}),{status:"declined",number:null});
  for(const number of ["+1234567","+123456789012345",assignment.number])assert.deepEqual(decision({...assignment,number}),{status:"assigned",number});
  for(const bad of [null,0,"yes",{},[],{status:"declined",number:null},{...assignment,other:true},
    { ...assignment,verified:false},{...assignment,verified:1},{...assignment,status:"pending"},
    ...[1,null,"+123456","+012345678","+1234567890123456","1234567","+123456x"].map(number=>({...assignment,number}))])assert.equal(decision(bad),undefined);
});
test("database isolation, concurrent requests, stale decisions, uniqueness and account deletion",async(t)=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec("CREATE TABLE accounts(id uuid PRIMARY KEY, guest_left int, stopped_at timestamptz); CREATE TABLE identities(account_id uuid);"+phoneSchema);
  const a=randomUUID(),b=randomUUID(),c=randomUUID(), lines=new PhoneRequests(db);
  await db.query("INSERT INTO accounts(id) VALUES ($1),($2),($3)",[a,b,c]);
  await db.query("INSERT INTO identities VALUES($1),($2)",[a,b]);
  assert.equal(await lines.current(a),null);
  assert.equal(await lines.submit(c,input),undefined);
  await db.query("UPDATE accounts SET guest_left=0 WHERE id=$1",[a]);
  assert.equal(await lines.submit(a,input),undefined);
  await db.query("UPDATE accounts SET guest_left=NULL WHERE id=$1",[a]);
  const sent=(await Promise.all([lines.submit(a,input),lines.submit(a,input)])).filter(Boolean);
  assert.equal(sent.length,1);
  const id=sent[0].id;
  assert.equal(sent[0].status,"pending");assert.equal(sent[0].area,"0201");
  assert.equal((await lines.queue())[0].account,a);
  assert.equal(await lines.current(b),null);
  assert.equal(await lines.cancel(b,id),undefined);
  assert.equal((await lines.cancel(a,id)).status,"cancelled");
  const next=await lines.submit(a,input);
  assert.notEqual(next.id,id);
  assert.equal(await lines.cancel(a,id),undefined);
  assert.equal(await lines.resolve(id,assignment),undefined);
  assert.equal((await lines.resolve(next.id,decision({status:"declined"}))).status,"declined");
  const again=await lines.submit(a,input);
  const other=await lines.submit(b,input);
  await db.query("UPDATE accounts SET stopped_at=now() WHERE id=$1",[b]);
  assert.equal(await lines.resolve(other.id,assignment),undefined);
  await db.query("UPDATE accounts SET stopped_at=NULL WHERE id=$1",[b]);
  assert.equal((await lines.resolve(again.id,assignment)).number,assignment.number);
  assert.equal(await lines.resolve(other.id,assignment),undefined);
  assert.equal(await lines.cancel(a,again.id),undefined);
  assert.equal(await lines.submit(a,input),undefined);
  assert.equal((await lines.queue()).length,1);
  assert.equal((await lines.current(a)).status,"assigned");
  await db.query("DELETE FROM accounts WHERE id=$1",[a]);assert.equal(await lines.current(a),null);
  assert.equal((await lines.resolve(other.id,assignment)).status,"assigned");
  assert.deepEqual(await lines.queue(),[]);
});
test("database errors are not mistaken for duplicate numbers",async()=>{
  const fatal=Error("db");
  const lines=new PhoneRequests({query:async()=>{throw fatal;}});
  await assert.rejects(lines.resolve(randomUUID(),assignment),fatal);
});
