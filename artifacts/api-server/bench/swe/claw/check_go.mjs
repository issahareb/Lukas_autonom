// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real local go test, Git diff and independent apply. Scripted answers. No official tasks.
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { isolate } from "../../regression/local-only.mjs";
isolate();
const { solveTask } = await import("../../../src/bench/swe-coder.ts");
process.env.LUKAS_MODEL_CODE = "local:scripted";
process.env.LUKAS_SWE_REASONING_EFFORT = "xhigh";
const root = mkdtempSync(join(tmpdir(), "lukas-go-"));
const env = { PATH: process.env.PATH, HOME: root, TMPDIR: root, LANG:"C.UTF-8",
  GOTOOLCHAIN:"local", GOPROXY:"off", GOFLAGS:"-mod=readonly -buildvcs=false",
  CGO_ENABLED:"0", GOMAXPROCS:"2", GOSUMDB:"off", GOWORK:"off", GIT_CONFIG_NOSYSTEM:"1" };
function command(cwd, args, expected=0, input) {
  const {status,stdout,stderr} = spawnSync(args[0],args.slice(1),{env,cwd,input,encoding:"utf8",timeout:120_000});
  if (expected !== undefined && expected !== null) assert.equal(status,expected,String(stderr).slice(0,250));
  return {code:status,out:stdout+stderr};
}
const source = "package stock\nfunc available(onHand, reserved int) int { return onHand }\n";
const test = 'package stock\nimport "testing"\nfunc TestStock(t *testing.T){\n'+
  ' for _, c := range [][3]int{{8,3,5},{1,4,0},{0,0,0},{8,0,8}} { if got:=available(c[0],c[1]); got!=c[2] { t.Errorf("wrong stock %d",got) } }\n}\n';
const go = ["go","test","-count=1","./..."];
function fixture(folder) {
  mkdirSync(folder);
  writeFileSync(join(folder,"go.mod"),"module example.invalid/stock\n\ngo 1.20\n");
  writeFileSync(join(folder,"stock.go"),source);
  writeFileSync(join(folder,"stock_test.go"),test);
  command(folder,["git","init","-q"]);
  command(folder,["git","add","."]);
  command(folder,["git","-c","user.name=Toy","-c","user.email=toy@example.invalid","commit","-qm","fixture"]);
}
const call=(name,data)=>({name,arguments:JSON.stringify(data)});
const change=(old_str,new_str)=>call("str_replace",{path:"stock.go",old_str,new_str});
const run=call("bash",{command:go.join(" ")});
const finish=call("finish",{summary:"synthetic check"});
const good="if reserved > onHand { return 0 }; return onHand - reserved";
async function probe(regression) {
  const name=regression?"correction":"direct", cwd=join(root,name);
  fixture(cwd);
  const target=join(cwd,"stock.go");
  const baseline=command(cwd,go,1);
  assert.match(baseline.out,/FAIL: TestStock/);
  const steps=regression?[change("return onHand","return onHand - reserved"),run,finish,
    change("return onHand - reserved",good),run,finish]:[change("return onHand",good),run,finish];
  let at=0;
  const tests=[];
  const solution=await solveTask({container:"isolated",aufgabe:"Fix stock.",out:join(root,name+"-logs"),
    maxRunden:steps.length,wiederholPauseMs:0,async modell(req){
      const step=steps[at++];
      assert.equal(req.effort,"xhigh");
      return {content:"",route:req.route,toolCalls:[{...step,id:"step"+at}],finishReason:"tool_calls",
        usage:{rein:4,raus:2,cacheRead:0,cacheWrite:0,measured:true},kostenUsd:0};
    },async ausfuehren(cmd,input){
      if(cmd==="cat '/testbed/stock.go'")return {code:0,out:readFileSync(target,"utf8")};
      if(cmd==="cat > '/testbed/stock.go'"){writeFileSync(target,input);return {code:0,out:""};}
      if(cmd===go.join(" ")){const r=command(cwd,go,null);tests.push(r.code);return r;}
      if(cmd.startsWith("git status --porcelain"))return command(cwd,["git","status","--porcelain"]);
      if(cmd==="git diff"||cmd==="git diff HEAD")return command(cwd,["git","diff","HEAD"]);
      throw Error("Unexpected command");
    }});
  assert.equal(solution.finish,"stop");
  const judge=join(root,name+"-verify");
  fixture(judge);
  command(judge,["git","apply","--check","-"],0,solution.patch);
  command(judge,["git","apply","-"],0,solution.patch);
  assert.equal(readFileSync(join(judge,"stock_test.go"),"utf8"),test);
  const fixed=command(judge,go,null);
  console.log(JSON.stringify({name,steps:at,tests,judge:fixed.code,patch:createHash("sha256").update(solution.patch).digest("hex")}));
  assert.equal(fixed.code,0,"The independently applied patch must pass");
  assert.deepEqual(tests,regression?[1,0]:[0]);
}
try {
  assert.match(command(root,["go","version"]).out,/^go version go/);
  await probe(false);
  await probe(true);
} finally {
  rmSync(root,{recursive:true,force:true});
}
