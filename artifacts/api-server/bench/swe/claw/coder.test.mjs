// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Drives the real solver without a provider, files from a benchmark or Docker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { isolate } from "../../regression/local-only.mjs";
isolate();
Object.assign(process.env,{ LUKAS_MODEL_CODE:"local:fake", LUKAS_SWE_REASONING_EFFORT:"xhigh" });
const { solveTask, TOOLS, SYSTEM } = await import("../../../src/bench/swe-coder.ts");
const call=(name,args)=>({name,arguments:typeof args==="string"?args:JSON.stringify(args)});
const finish=call("finish",{summary:"ready"});
const write=call("create_file",{path:"parser.go",content:"package parser\n"});
const run=call("bash",{command:"go test ./parser"});
async function drive(steps,opts={}){
  const out=mkdtempSync(join(tmpdir(),"claw-toy-"));
  const writes=[],seen=[],tests=[];
  let i=0;
  try{
    const answer=await (opts.solver ?? solveTask)({
      aufgabe:"Correct the isolated parser.",out,container:"toy",maxRunden:steps.length,wiederholPauseMs:0,
      async modell(request){
        assert.equal(request.effort,"xhigh");
        assert.equal(request.allowFallback,false);
        const step=steps[i++];
        if(step==="broke")throw Error("Lokales Modell 402: insufficient credits");
        if(step==="private")throw Error("HTTP 403: private-diagnostic-example "+process.env.LUKAS_LOCAL_API_KEY);
        if(step==="lost")throw Error("offline loss");
        return {content:"",route:request.route,finishReason:"tool_calls",
          toolCalls:[step].flat().map((c,index)=>({...c,id:"t-"+i+"-"+index})),
          usage:{measured:true,rein:130,raus:10,cacheRead:20,cacheWrite:10},
          kostenUsd: opts.unpriced?undefined:0.000012345};
      },
      async ausfuehren(command,data){
        seen.push(command);
        if(data!==undefined)writes.push(String(data));
        if(command==="go test ./parser"){
          const code=opts.fail&&tests.length===0?1:0;
          tests.push(code);return {code,out:code?"FAIL parser":"ok parser"};
        }
        if(command.startsWith("git status"))return {code:0,out:opts.empty?"":"M parser.go"};
        if(command==="git diff"||command==="git diff HEAD")return {code:opts.gitError?1:0,out:opts.gitError?"fatal: no checkout":opts.empty?"":"Ändern\n"};
        if(command.startsWith("cat "))return {code:0,out:opts.truncated?"before"+"a".repeat(4_000_000):(opts.source ?? "before")};
        return {code:0,out:""};
      }});
    const result=JSON.parse(readFileSync(join(out,"result.json")));
    const rows=file=>existsSync(join(out,file))?readFileSync(join(out,file),"utf8").trim().split("\n").filter(Boolean).map(s=>JSON.parse(s)):[];
    return {answer,result,receipts:rows("usage.jsonl"),log:rows("transcript.jsonl"),seen,tests,writes};
  }finally{rmSync(out,{recursive:true,force:true});}
}

test("Docker receives no provider secrets and an echoed error stays out of the evidence files",async()=>{
  const sentinel="synthetic-provider-only-key";
  const request="private-diagnostic-example";
  const prior=process.env.LUKAS_LOCAL_API_KEY;
  process.env.LUKAS_LOCAL_API_KEY=sentinel;
  try {
    const {dockerEnvironment}=await import("../../../src/bench/swe-coder.ts");
    const {result,receipts,log}=await drive(["private"]);
    assert.equal(result.finish,"access_blocked");
    const saved=JSON.stringify({result,receipts,log});
    assert.ok(!saved.includes(sentinel)&&!saved.includes(request));
    assert.deepEqual(dockerEnvironment({PATH:"/usr/bin",DOCKER_HOST:"unix:///var/run/docker.sock",
      LUKAS_LOCAL_API_KEY:sentinel,OPENROUTER_API_KEY:sentinel,NODE_OPTIONS:sentinel,SERVICE_ACCESS:sentinel}),
      {PATH:"/usr/bin",DOCKER_HOST:"unix:///var/run/docker.sock"});
  } finally {
    if (prior===undefined)delete process.env.LUKAS_LOCAL_API_KEY;
    else process.env.LUKAS_LOCAL_API_KEY=prior;
  }
});

test("isolated task totals preserve exact small costs, cache buckets, xhigh and UTF-8 bytes",async()=>{
  const results=await Promise.all([drive([write,run,finish]),drive([write,run,finish])]);
  for(const {answer,result,receipts} of results){
    assert.equal(answer.finish,"stop");
    assert.equal(result.usage.input,300);
    assert.equal(result.usage.output,30);
    assert.equal(result.usage.cacheRead,60);
    assert.equal(result.usage.cacheWrite,30);
    assert.ok(Math.abs(result.usage.costUsd-0.000037035)<1e-14);
    assert.equal(result.patchBytes,Buffer.byteLength("Ändern\n"));
    assert.deepEqual(receipts.map(r=>r.costUsd),Array(3).fill(0.000012345));
    assert.ok(receipts.every(r=>r.requestedEffort==="xhigh"&&r.model==="local:fake"));
  }
});
test("a missing price is unknown, never recorded as free",async()=>{
  const {result,receipts}=await drive([write,run,finish],{unpriced:true});
  assert.equal(result.usage.costUsd,undefined);
  assert.equal(result.usage.unpriced,3);
  assert.ok(receipts.every(r=>r.costUsd===null));
});
test("a lost response remains an unresolved attempt beside the successful retry",async()=>{
  const {receipts,result}=await drive(["lost",write,run,finish]);
  assert.equal(receipts.length,4);
  assert.equal(receipts[0].status,"error");
  assert.equal(receipts[0].costUsd,null);
  assert.equal(result.usage.costUsd,undefined);
  assert.equal(result.usage.unpriced,1);
  assert.equal(result.usage.output,30);
  assert.equal(result.finish,"stop");
});
test("a reproduction still prompts for the closest test after an earlier missing check",async()=>{
  const {result,tests,log}=await drive([write,finish,call("bash",{command:"go run /tmp/check.go"}),finish,run,finish]);
  assert.deepEqual(log.filter(x=>x.tool==="finish").map(x=>x.ok),[false,false,true]);
  assert.deepEqual(tests,[0]);
  assert.equal(result.finish,"stop");
});
test("a failing Go suite cannot authorize the next finish and the corrected suite still runs",async()=>{
  const {tests,result,log}=await drive([write,run,finish,run,finish],{fail:true});
  assert.deepEqual(tests,[1,0]);
  assert.deepEqual(log.filter(x=>x.tool==="finish").map(x=>x.ok),[false,true]);
  assert.equal(result.finish,"stop");
});
test("a test before a write in the same response is stale",async()=>{
  const {result,tests}=await drive([[run,write,finish],run,finish]);
  assert.deepEqual(tests,[0,0]);
  assert.equal(result.finish,"stop");
});
test("a failed final diff is not a patch and repeating finish cannot claim an empty patch",async()=>{
  const {result,answer}=await drive([write,run,finish],{gitError:true});
  assert.notEqual(result.finish,"stop");
  assert.equal(answer.patch,"");
  assert.equal(result.patchBytes,0);
  assert.notEqual((await drive([finish,finish,finish],{empty:true})).result.finish,"stop");
});
test("a malformed tool cannot erase a source file or approve a finish",async()=>{
  const {writes,log}=await drive([
    call("create_file",'{"path":"parser.go","path":"other.go","content":"bad"}'),
    call("create_file",{path:"parser.go"}),
    call("str_replace",{path:"parser.go",old_str:"before"}),
    call("finish","{broken"),write,run,finish]);
  assert.deepEqual(writes,["package parser\n"]);
  assert.ok(log.filter(x=>x.tool).slice(0,4).every(row=>!row.ok));
});
test("a billing block ends the current task before further dispatch",async()=>{
  const {result,receipts}=await drive(["broke",write,run,finish]);
  assert.equal(receipts.length,1);
  assert.equal(result.finish,"billing_blocked");
});
test("a partial large file read cannot be written back as a truncated file",async()=>{
  const {writes}=await drive([call("str_replace",{path:"parser.go",old_str:"before",new_str:"after"})],{truncated:true});
  assert.equal(writes.length,0);
});
async function replaceIn(source, oldText, newText, solver) {
  const change = call("str_replace", { path: "parser.go", old_str: oldText, new_str: newText });
  const { writes, seen, log } = await drive([change], { source, solver });
  const event = log.find(entry => entry.tool === "str_replace");
  assert.ok(event, "the tool must record its decision");
  return { writes, seen, event };
}

async function rejectOverlappingMatches(solver) {
  for (const [source, oldText] of [["aaa", "aa"], ["ababa", "aba"], ["🍏🍏🍏", "🍏🍏"]]) {
    const { writes, seen, event } = await replaceIn(source, oldText, "x", solver);
    assert.equal(event.ok, false, "refuse an ambiguous edit of " + source);
    assert.match(event.ergebnis, /include more context/i);
    assert.deepEqual(writes, []);
    assert.ok(!seen.some(command => command.startsWith("cat >")));
  }
}

async function checkEditLocation(newText, solver) {
  const lines = ["existing first", "🚲", "3", "4", "5", "6", "7", "8", "before", "after", "11", "12", "13", "14"];
  const source = lines.join("\r\n");
  const { writes, event } = await replaceIn(source, "before", newText, solver);
  assert.equal(event.ok, true);
  lines[8] = newText;
  assert.deepEqual(writes, [lines.join("\r\n")]);
  assert.match(event.ergebnis, /Lines 6-/);
  assert.ok(event.ergebnis.includes("     9\t" + newText + "\r\n    10\tafter"));
  assert.ok(!event.ergebnis.includes("     1\t"));
}

test("a replacement is ambiguous even when the candidate spans overlap", () => rejectOverlappingMatches());
test("an empty replacement previews the edited line", () => checkEditLocation(""));
test("a replacement already present on line one previews the new occurrence", () => checkEditLocation("existing first"));
test("the editor keeps replacement tokens literal and preserves line endings", () => checkEditLocation("$$ $& $1 $'"));

test("a multiline replacement marks the edited range even if it matches an earlier block", async () => {
  const source = "alpha\nbeta\n3\n4\n5\n6\n7\n8\n9\none\ntwo\n11\n12\n13\n14\n15";
  const { event, writes } = await replaceIn(source, "one\ntwo", "alpha\nbeta");
  assert.ok(event.ok);
  assert.deepEqual(writes, [source.replace("one\ntwo", "alpha\nbeta")]);
  assert.match(event.ergebnis, /Lines 7-15 now:/);
  assert.match(event.ergebnis, /    10\talpha\n    11\tbeta\n    12\t11/);
});
test("missing and repeated spans leave the original file alone", async () => {
  for (const [source, reason] of [["zero", /not found/], ["abab", /more context/]]) {
    const { writes, event } = await replaceIn(source, "ab", "next");
    assert.equal(event.ok, false);
    assert.deepEqual(writes, []);
    assert.match(event.ergebnis, reason);
  }
  const { event, writes } = await replaceIn("baaa", "aaa", "");
  assert.equal(event.ok, true);
  assert.deepEqual(writes, ["b"]);
  assert.match(event.ergebnis, /Lines 1-1 now:\n     1\tb$/);
});

test("a fixed pass can still use the ordinary successful flow without extra turns",async()=>{
  const {result,tests}=await drive([write,run,finish]);
  assert.equal(result.finish,"stop");
  assert.equal(result.runden,3);
  assert.deepEqual(tests,[0]);
});

test("the standalone bundle runs the same tool sequence and accounts for every call without the application database", async () => {
  const { buildCoder } = await import("../build-coder.mjs");
  const directory = mkdtempSync(join(tmpdir(), "claw-bundle-"));
  try {
    const file = join(directory, "lukas-coder.mjs");
    writeFileSync(file, await buildCoder(), { flag: "wx" });
    const coder = await import(pathToFileURL(file).href);
    assert.equal(coder.solveTask, coder.loeseAufgabe);
    assert.deepEqual(coder.TOOLS, TOOLS);
    assert.equal(coder.SYSTEM, SYSTEM);
    await rejectOverlappingMatches(coder.solveTask);
    await checkEditLocation("", coder.solveTask);
    await checkEditLocation("existing first", coder.solveTask);
    for (const steps of [[write, run, finish], ["broke", finish]]) {
      const expected = await drive(steps);
      const actual = await drive(steps, { solver: coder.solveTask });
      assert.deepEqual(actual.seen, expected.seen);
      assert.deepEqual(actual.writes, expected.writes);
      assert.equal(actual.answer.patch, expected.answer.patch);
      // The result includes elapsed seconds, which may differ across executions.
      const { dauerSek: elapsed, ...outcome } = actual.result;
      const { dauerSek: referenceElapsed, ...baseline } = expected.result;
      assert.ok(elapsed >= 0 && referenceElapsed >= 0);
      assert.deepEqual(outcome, baseline);
      assert.equal(actual.receipts.length, expected.receipts.length);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
