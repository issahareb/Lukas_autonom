// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ReviewQueue,beginUpload,fitsMessage,videoQuota,scratchAvailable } from "../artifacts/api-server/src/lib/media-capacity.ts";

const MiB=2**20;
test("independent uploads cannot bypass the chat envelope",()=>{
  const item=(mib,video=true)=>({sizeBytes:mib*MiB,video});
  assert(fitsMessage([item(128)]));
  assert(fitsMessage([item(108),item(20,false)]));
  assert(!fitsMessage([item(128),item(1,false)]));
  assert(!fitsMessage([item(1),item(1)]));
  assert(!fitsMessage(Array(25).fill(item(20,false))));
  assert(!fitsMessage([item(-1)]));
  assert.equal(videoQuota("896"),896*MiB);
  for(const s of ["","-2","0","NaN","1.5","9".repeat(90)])assert.equal(videoQuota(s),0);
});
test("two upload slots and scratch admission are independent of the rate limiter",async()=>{
  const a=beginUpload(),b=beginUpload();
  assert.equal(beginUpload(),null);
  a();a();const c=beginUpload();assert(c);assert.equal(beginUpload(),null);c();b();
  assert.equal(await scratchAvailable(Number.MAX_VALUE),false);
});
test("one review, two queued, FIFO promotion, cancellation and timeout release",async()=>{
  const q=new ReviewQueue(100),signal=new AbortController().signal;
  const one=await q.acquire(signal);
  const cancel=new AbortController();
  const next=q.acquire(signal),last=q.acquire(cancel.signal);
  assert.equal(await q.acquire(signal),null);
  cancel.abort();await assert.rejects(last,{name:"AbortError"});
  const timed=q.acquire(signal);
  one();one();const second=await next;assert(second);
  assert.equal(await timed,null);second();
  const final=await q.acquire(signal);final();
});
test("disabled blocks shell and legacy SSH even if keys remain, and keeps independent browsing",async()=>{
  Object.assign(process.env,{LUKAS_EXECUTION_BACKEND:" DISABLED ",LUKAS_BROWSER_URL:"http://browser.invalid",
    LUKAS_BACKGROUND_PAUSED:"true",LUKAS_PAUSE_VPS_BACKGROUND:"true",
    VPS_SSH_HOST:"127.0.0.1",VPS_SSH_PORT:"1",VPS_SSH_KEY:"invalid-fixture"});
  const api=await import("../artifacts/api-server/src/lib/code-sandbox.ts");
  assert.equal(api.isIsolatedBackend(),false);
  for(const run of [()=>api.executeCommand(1,"false"),()=>api.executeOnHost("false"),()=>api.sshExec("false",20)])
    await assert.rejects(run,/execution is disabled/);
  const {stableToolSet}=await import("../artifacts/api-server/src/lib/tool-selection.ts");
  const names=["execute_command","execute_on_host","reset_sandbox","browse_page","browser_do","query_memory"];
  assert.deepEqual(stableToolSet("paused",names),names.slice(3));
  delete process.env.LUKAS_BROWSER_URL;
  assert.deepEqual(stableToolSet("paused",names),["query_memory"]);
  const log=execFileSync(process.execPath,["artifacts/api-server/scripts/pause-vps-background.mjs"],{encoding:"utf8"});
  assert.equal(JSON.parse(log).skipped,true);
});
