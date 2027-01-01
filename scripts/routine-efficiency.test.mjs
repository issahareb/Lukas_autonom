// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locate, collectWindows, questionEvidence } from "../lib/lukas-core/src/model/evidence-windows.ts";
import { reviewedRoutine, acceptsRoutine } from "../lib/lukas-core/src/model/routine-routing.ts";
import { reviewedRoutes } from "./reviewed-routes.mjs";

test("exact evidence, literal metacharacters, paging and UTF-16 offsets",async()=>{
  const text="a".repeat(900)+"[a-z] € 23"+"😀".repeat(1200)+"PR-316";
  const terms=["[a-z]","PR-316","missing"];
  assert.deepEqual(locate(text,terms,0,800).counts,[1,1,0]);
  const data=JSON.parse(await collectWindows(text,"r",terms,910,""));
  assert.deepEqual(data.counts,[0,1,0]);
  assert.ok(data.excerpts.some(e=>e.text.includes("PR-316")));
  for (const e of data.excerpts) {
    assert.equal(e.text,text.slice(e.start,e.end));
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(e.text));
  }
  assert.match(questionEvidence(text,"Suche PR-316",500,text.length),/PR-316/);
  assert.match(await collectWindows(text,"r",Array(9).fill("a"),0,""),/^Fehler/);
});

test("persistent index requires exact current bytes, tolerates corruption and isolates scopes",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"lukas-evidence-"));
  const names=["LUKAS_EVIDENCE_DIR","LUKAS_EVIDENCE_KEY_HEX"];
  const old=names.map(n=>process.env[n]);
  t.after(async()=>{
    names.forEach((name,i)=>{ if(old[i]===undefined) delete process.env[name]; else process.env[name]=old[i]; });
    await rm(dir,{recursive:true,force:true});
  });
  process.env.LUKAS_EVIDENCE_DIR=dir;
  process.env.LUKAS_EVIDENCE_KEY_HEX=randomBytes(32).toString("hex");
  const read=(body,scope="a")=>collectWindows(body,"ref",["personal-fixture"],0,scope);
  const a=await read("personal-fixture");
  const file=join(dir,(await readdir(dir))[0]);
  const original=await readFile(file);
  assert.equal(original.includes("personal-fixture"),false);
  assert.equal(await read("personal-fixture"),a);
  assert.deepEqual(await readFile(file),original);
  await writeFile(file,randomBytes(72));
  assert.equal(await read("personal-fixture"),a);
  assert.deepEqual(JSON.parse(await read("different","b")).counts,[0]);
  assert.deepEqual(JSON.parse(await read("different")).counts,[0]);
});

test("routine review is endpoint-specific, current, cheaper and regression-free",()=>{
  const source={provider:"openai",model:"primary",profile:"general",reason:"test"};
  const local={provider:"local",model:"routine",base:"http://localhost:8100",context:32000,profile:"fast"};
  const endpointSha256=createHash("sha256").update(local.base).digest("hex");
  const now=Date.now();
  const pairs=Array.from({length:30},(_,i)=>{
    const before={fixture:String(i),model:"openai:primary",costBasis:"full",task:"text",profile:"general",
      singleModel:true,reviewed:true,metered:true,synthetic:false,solved:true,permissionViolations:0,
      measuredAt:now,costMicros:100,accuracy:1,completeness:1,autonomy:1,lostContext:0,questions:0};
    return {before,after:{...before,model:"local:routine",endpointSha256,includesHosting:true,costMicros:80}};
  });
  const [report]=reviewedRoutes(pairs,now);
  const choose=(patch={})=>reviewedRoutine(source,[local],"text",JSON.stringify([{...report,...patch}]),now);
  assert.equal(choose().backup[0],source);
  for(const patch of [{samples:29},{includesHosting:false},{endpointSha256:"other"},{regressions:1},
    {targetSolved:29},{targetMicros:2999},{measuredAt:now-31*86400000}]) assert.equal(choose(patch),undefined);
  assert.equal(reviewedRoutine(source,[local],"code",JSON.stringify([report]),now),undefined);
  const reply={toolCalls:[],content:"Hallo {{name}}",finishReason:"stop"};
  assert.ok(acceptsRoutine(reply,"{{name}}"));
  assert.ok(!acceptsRoutine(reply,"{{date}}"));
  assert.ok(!acceptsRoutine({...reply,toolCalls:[{}]},""));
  assert.ok(!acceptsRoutine({...reply,finishReason:"length"},""));
  pairs[0].after.autonomy=0;
  assert.equal(reviewedRoutes(pairs,now)[0].regressions,1);
});
