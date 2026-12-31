// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { dispatch } from "../services/wallet/protocol.ts";
import { profileBlocks } from "../artifacts/api-server/src/lib/sensitive-profile.ts";
const version="a".repeat(64), tenant="acme", now=1000;
const grant={version,id:1,until:now+30000};
const input={sitzung:"example",schritte:[{art:"tippe",text:"{{PASSWORT}}"}]};
const request={op:"operate",tenant,input,grant};
function fixture(){
  const claimed=new Set(), calls=[];
  const backend={tenant,stamp:async()=>version,claim:async(id,digest,deadline)=>{
    assert.match(digest,/^[0-9a-f]{64}$/);assert.equal(deadline,grant.until);
    if(claimed.has(id))return false;
    claimed.add(id);return true;
  },tool:async(...args)=>{calls.push(args);return "metadata";},operate:async(...args)=>{
    calls.push(args);
    return {ok:true,schritte:[{art:"tippe",ok:true,nummer:1,info:"secret"}],url:"secret",bild:"secret"};
  }};
  return {calls,claimed,backend,send:msg=>dispatch(msg,backend,now)};
}
test("owner profile has no shell",()=>{
  for(const key of ["execute_on_host","execute_command","reset_sandbox"])assert.ok(profileBlocks(key,"broker"));
  for(const key of ["wallet","browser_do","browser_uebergabe"])assert.ok(!profileBlocks(key,"broker"));
});
test("scoped, atomic and redacted",async()=>{
  const {send,calls}=fixture();
  const results=await Promise.allSettled([send(request),send(request)]);
  const done=results.filter(r=>r.status==="fulfilled");
  assert.equal(done.length,1); assert.equal(JSON.parse(done[0].value).prefillComplete,true);
  assert.equal(JSON.parse(done[0].value).status,"unklar");
  assert.ok(!done[0].value.includes("secret"));assert.deepEqual(calls,[[input,version]]);
});
test("refuse unrelated, malformed, expired or changed approvals before dispatch",async()=>{
  const {send,calls,claimed}=fixture();
  for(const patch of [{tenant:"other"},{op:"reveal"},{grant:undefined},{token:"x"},
    ...[{id:0},{until:now},{until:now-1},{until:now+30001},{version:"b".repeat(64)},{version:"!"}].map(changes=>({grant:{...grant,...changes}})),
    ...[{}, {schritte:[]},{schritte:Array(101).fill({})},...["tresor","zugang","schutz","publicRead"].map(k=>({...input,[k]:false}))].map(input=>({input}))])
    await assert.rejects(send({...request,...patch}));
  assert.equal(claimed.size,0);assert.deepEqual(calls,[]);
});
test("failed browser delivery cannot be retried",async()=>{
  const {send,backend}=fixture();
  backend.operate=async()=>{throw Error("lost");};
  await assert.rejects(send(request),/lost/);await assert.rejects(send(request),/consumed/);
});
test("narrow tool vocabulary, no admin operations",async()=>{
  const {send,calls}=fixture();
  assert.equal(await send({op:"stamp",tenant}),version);
  const tool={tenant,op:"tool",telephone:false,conversation:7};
  for(const aktion of ["liste","neues_konto"]){
    const input={aktion};
    assert.equal(await send({...tool,input}),"metadata");
    assert.deepEqual(calls.at(-1),[input,7,false,null]);
    await assert.rejects(send({...tool,input,grant}));
  }
  const input={aktion:"benutzername"};
  await assert.rejects(send({...tool,input}));
  await assert.rejects(send({...tool,input:{aktion:"zeigen"},grant}));
  assert.equal(await send({...tool,input,grant}),"metadata");
  assert.deepEqual(calls.at(-1),[input,7,false,version]);
  await assert.rejects(send(request),/consumed/);
});
