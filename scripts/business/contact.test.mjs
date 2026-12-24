// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {lookup} from "./contact.mjs";

const token = "synthetic-token";
const uuid = "00000000-0000-4000-8000-000000000001";
const options = {provider:"pipedrive",company:"demo",id:"12",token};
const sample = {id:12,name:"A Example",phone:"do not export"};
for (const [provider,id,body,url] of [
  ["lexware",uuid,{id:uuid,company:{name:sample.name}},"https://api.lexware.io/v1/contacts/"+uuid],
  ["sevdesk","12",{objects:[{id:"12",surename:"A",name:"Example"}]},"https://my.sevdesk.de/api/v1/Contact/12"],
  ["hubspot","12",{id:"12",properties:{firstname:"A",lastname:"Example",phone:"private"}},"https://api.hubapi.com/crm/v3/objects/contacts/12?properties=firstname,lastname"],
  ["pipedrive","12",{success:true,data:sample},"https://demo.pipedrive.com/api/v2/persons/12"],
]) test(provider+" issues one bounded read and returns only contact identity",async()=>{
  const requests=[];
  const result=await lookup({...options,provider,id},async (...args)=>{requests.push(args);return Response.json(body)});
  assert.deepEqual(result,{provider,id,displayName:sample.name});
  assert.equal(requests.length,1);
  const [[href,init]]=requests;
  assert.equal(href,url);
  assert.equal(init.redirect,"error");
  assert.equal(init.method,"GET");
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers["x-api-token"]??init.headers.Authorization,
      ["pipedrive","sevdesk"].includes(provider)?token:"Bearer "+token);
});
test("reject unknown providers, ambiguous destinations and unconfigured tokens before transport", async()=>{
  let calls=0;
  for(const delta of [{provider:"datev"},{provider:"__proto__"},{company:"org.tld"},{company:"x@host"},
    {id:"1?x"},{id:12},{id:"../2"},{token:""},{token:"a\nb"},{provider:"lexware"}])
    await assert.rejects(lookup({...options,...delta},async()=>{calls++}),/configuration/);
  assert.equal(calls,0);
});
test("no retry or sensitive output on errors, mismatched identities or unexpected data",async()=>{
  for(const response of [
    ()=>{throw Error(token)},()=>Response.redirect("https://example.invalid"),
    ()=>Response.json({token},{status:429}),()=>Response.json({token},{status:401}),
    ()=>new Response("{"),()=>Response.json({success:false,data:sample}),
    ...[{id:123},{name:token},{name:"A\nB"},{name:" "},{archived:true},{name:"x".repeat(262145)}]
      .map(delta=>()=>Response.json({success:true,data:{...sample,...delta}})),
  ]) {
    let calls=0;
    await assert.rejects(lookup(options,async()=>{calls++;return response()}),
      {message:"Contact lookup failed. Check access and record identity."});
    assert.equal(calls,1);
  }
});
