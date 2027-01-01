// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { openReplay, replay, compare } from "./turn-replay.mjs";
import { withLocalReplay, traceTurn } from "../lib/lukas-core/src/model/turn-replay.ts";
import { ReadStrategy } from "../lib/lukas-core/src/model/read-strategy.ts";

const args = '{"url":"https://example.invalid"}';
const body = "x".repeat(15000)+"end";
const sample = [
  ["task",{content:"fixture"}],
  ["request",{attemptId:"a"}],
  ["usage",{attemptId:"a",status:"ok",reportedUsd:null}],
  ["reply",{attemptId:"a",calls:[{id:"s",name:"browse_page",arguments:args}]}],
  ["batch",{calls:[{id:"s",name:"browse_page",arguments:args}],
    results:[{role:"tool",tool_call_id:"s",content:body}]}],
  ["final",{answer:"done"}],
].map(([kind,data])=>({kind,data}));

test("strict offline sequence, no alternative dispatch",()=>{
  const turn = replay(sample);
  assert.throws(()=>turn.finish());
  assert.throws(()=>turn.next("browser_do",args));
  assert.throws(()=>turn.next("browse_page","{}"));
  assert.equal(turn.next("browse_page",args),body);
  turn.finish();
  assert.throws(()=>turn.next("browse_page",args));
  assert.throws(()=>replay(sample.filter(e=>e.kind!=="usage")));
  assert.throws(()=>replay(sample.filter(e=>e.kind!=="reply")));
});

test("capture requires the selected dev turn, rejects secrets and detects tampering",async t=>{
  const original = {...process.env};
  const turn = randomUUID(), key = randomBytes(32).toString("hex");
  const file = join(tmpdir(),"lukas-"+turn+".replay");
  t.after(async()=>{
    for (const name of ["NODE_ENV","LUKAS_REPLAY_TURN","LUKAS_REPLAY_KEY_HEX","LUKAS_ISOLATED_WORKSPACE"]) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
    await unlink(file).catch(()=>{});
  });
  Object.assign(process.env,{NODE_ENV:"production",LUKAS_REPLAY_TURN:turn,LUKAS_REPLAY_KEY_HEX:key,LUKAS_ISOLATED_WORKSPACE:""});
  const emit = async()=>{ for (const e of sample) traceTurn(e.kind,e.data); return 42; };
  assert.equal(await withLocalReplay(turn,emit),42);
  await assert.rejects(readFile(file),{code:"ENOENT"});
  process.env.NODE_ENV="development";
  await withLocalReplay(turn,async()=>{ traceTurn("request",{password:"sample"}); await emit(); });
  await assert.rejects(readFile(file),{code:"ENOENT"});
  await withLocalReplay(turn,emit);
  const bytes = await readFile(file);
  assert.equal(bytes.includes(body),false);
  assert.equal(openReplay(bytes,key).next("browse_page",args),body);
  bytes[12]^=1;
  assert.throws(()=>openReplay(bytes,key));
});

test("repeat hints never treat interactive actions as static reads",()=>{
  for (const name of ["mcp_find_tool","browse_page","browser_do","mcp_call"]) {
    const strategy = new ReadStrategy();
    const round = ()=>strategy.observe([{name,arguments:args}],["same"],[false]);
    assert.equal(round().length,0);
    assert.equal(round().length,["mcp_find_tool","browse_page"].includes(name)?1:0);
  }
});

test("missing receipts and unreviewed output do not earn savings or quality credit",()=>{
  const result = compare(replay(sample),replay(sample));
  assert.equal(result.reportedSavingUsd,null);
  assert.equal(result.quality,null);
  assert.equal(result.autonomy,null);
  assert.throws(()=>compare(replay(sample),{...replay(sample),task:"other"}));
});
