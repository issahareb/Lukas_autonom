// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { advanced, chain, checkFirst, economy, observeRoute, rankModels } from "./dynamic-routing";
import { fallbackRoutes } from "@workspace/lukas-core/model/model-router";

test("a later analysis must not turn a simple installation check into premium work",()=>{
  assert.equal(checkFirst("Prüfe, ob das richtig installiert ist. Anschließend den Code analysieren."),true);
  assert.equal(checkFirst("Analysiere den Quellcode"),false);
});
test("credentials, reviewed quality and availability change the set without modifying invitations",()=>{
  const keys=["AI_INTEGRATIONS_OPENAI_API_KEY","ANTHROPIC_API_KEY","GEMINI_API_KEY","GOOGLE_GENERATIVE_AI_API_KEY","GOOGLE_API_KEY","LUKAS_REVIEWED_ROUTES","LUKAS_ROUTE_POLICY","LUKAS_INFERENCE_MODE"];
  const saved=keys.map(k=>process.env[k]);
  try{
    for(const k of keys) delete process.env[k];
    process.env.ANTHROPIC_API_KEY="fixture";
    const routes=()=>rankModels(advanced,"code","code","premium",()=>0);
    assert.deepEqual(routes().map(x=>x.provider),["anthropic"]);
    process.env.GEMINI_API_KEY="fixture";
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY="fixture";
    assert.equal(new Set(routes().map(r=>r.provider)).size,3);
    process.env.LUKAS_REVIEWED_ROUTES=JSON.stringify([{task:"code",profile:"code",samples:40,
      source:"anthropic:claude-opus-5-6",target:"openai:gpt-6.3-astra",sourceSolved:32,targetSolved:40,measuredAt:Date.now()}]);
    const first=routes()[0]!;
    assert.equal(first.provider,"openai");
    observeRoute(first,false,200);
    assert.notEqual(routes()[0]!.provider,"openai");
    const small=chain(rankModels(economy,"fast","chat","small"))!;
    assert.equal(fallbackRoutes(small).length,2);
    assert.ok([small,...fallbackRoutes(small)].every(r=>!advanced.includes(r.provider+":"+r.model)));
    process.env.LUKAS_ROUTE_POLICY=JSON.stringify({chat:["google:gemini-4-carbon"]});
    assert.deepEqual(routes().map(r=>r.provider),["google"]);
  }finally{keys.forEach((key,i)=>{const v=saved[i];if(v===undefined)delete process.env[key];else process.env[key]=v;});}
});
