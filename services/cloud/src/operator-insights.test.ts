// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { eventFor, recordActivity, validComparison } from "./operator-insights";
import type { Db } from "./db";
test("activity contains neither opaque URLs nor user text",async()=>{
  const statements:unknown[][]=[];
  const db={query:async(...args:unknown[])=>{statements.push(args);return {rows:[]};}} as unknown as Db;
  assert.equal(eventFor("GET","/api/cloud/account"),undefined);
  assert.equal(eventFor("POST","/api/anthropic/conversations/12/messages"),"chat");
  assert.equal(eventFor("POST","/api/cloud/computer/run"),"computer");
  await recordActivity(db,"test","open");
  await recordActivity(db,"test","arbitrary client secret" as never);
  assert.equal(statements.length,1);
  assert.deepEqual(statements[0]?.[1],["test","open",0]);
});

test("feedback is constrained to service and relative perceived value",()=>{
  for (const service of ["ChatGPT","Gemini","Claude","Other"])
    for(const result of ["more","less","same","unsure"])assert.equal(validComparison(service,result),true);
  assert.equal(validComparison(["ChatGPT"],"more"),false);
  assert.equal(validComparison("ChatGPT","private text"),false);
  assert.equal(validComparison("unlisted","more"),false);
});
test("known cloud operations are recorded as categories only",()=>{
  assert.equal(eventFor("DELETE","/api/cloud/facts/11"),"memory");
  assert.equal(eventFor("PUT","/api/cloud/keys/test"),"provider");
  assert.equal(eventFor("POST","/api/lukas/aktionen/chat/12/123"),"approval");
  assert.equal(eventFor("POST","/api/cloud/operator/123/reset"),undefined);
  assert.equal(eventFor("POST","/api/cloud/activity/comparison"),undefined);
});
