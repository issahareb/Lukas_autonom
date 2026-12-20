// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Preload only in a synthetic fixture. Reject sockets and all unexpected
// commands. A failed check must never fall back to a real provider or Docker.
import assert from "node:assert/strict";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

assert.equal(process.env.LUKAS_FIXTURE, "claw-swe-offline-v1");
const root=process.env.FIXTURE_ROOT;
const index=Number(process.env.FIXTURE_INDEX);
assert.ok(root && Number.isSafeInteger(index) && index>=0);
assert.equal(readFileSync(join(root,"../.synthetic"),"utf8"),"offline-fixture");
const log=data=>appendFileSync(join(root,"../transport.jsonl"),JSON.stringify(data)+"\n",{mode:0o600});
Socket.prototype.connect=function(){throw Error("Offline fixture forbids network access.");};
const spawn=child.spawn;
child.spawn=function(file,args,options){
  assert.equal(file,"docker");
  assert.deepEqual(args.slice(0,5),["exec","-i","-w","/testbed","probe-"+index]);
  const insideTimeout=args[5]==="timeout";
  if(insideTimeout){
    assert.deepEqual(args.slice(5,8),["timeout","-k","5s"]);
    assert.ok(parseFloat(args[8])>0&&parseFloat(args[8])<=900&&args[8].endsWith("s"));
  }
  assert.equal(args.length,insideTimeout?12:8);
  assert.deepEqual(args.slice(-3,-1),["bash","-c"]);
  const command=args.at(-1).replace(/^source \/opt\/miniconda3\/bin\/activate testbed >\/dev\/null 2>&1 \|\| true; /,"");
  const jobs=new Map([
    ["cat '/testbed/calc.py'",[process.execPath,"-e","process.stdout.write(require('node:fs').readFileSync('calc.py'))"]],
    ["cat > '/testbed/calc.py'",[process.execPath,"-e","require('node:fs').writeFileSync('calc.py',require('node:fs').readFileSync(0))"]],
    ["python3 -B -m unittest -q test_calc",[process.env.FIXTURE_PYTHON,"-B","-m","unittest","-q","test_calc"]],
    ["git status --porcelain --untracked-files=no | head -50; git diff --stat | tail -3",["git","status","--porcelain"]],
    ["git status --porcelain --untracked-files=normal",["git","status","--porcelain","--untracked-files=normal"]],
    ["git diff",["git","diff","--no-color"]],
    ["git diff HEAD",["git","diff","--no-color","HEAD"]],
  ]);
  assert.ok(jobs.has(command),"Unexpected tool command in synthetic test");
  log({command,insideTimeout});
  const [bin,...argv]=jobs.get(command);
  return spawn(bin,argv,{...options,cwd:root,env:{PATH:process.env.PATH,LANG:"C.UTF-8",GIT_CONFIG_NOSYSTEM:"1"}});
};
syncBuiltinESMExports();

const steps=[
  ["str_replace",{path:"calc.py",old_str:"return -1",new_str:"return "+index}],
  ["bash",{command:"python3 -B -m unittest -q test_calc"}],
  ["finish",{summary:"synthetic check"}],
];
let turn=0,transient=false;
globalThis.fetch=async (url,options)=>{
  assert.equal(url,"https://openrouter.ai/api/v1/chat/completions");
  assert.ok(!options.headers.Authorization);
  const body=JSON.parse(options.body);
  assert.equal(body.reasoning?.effort,"xhigh");
  assert.equal(body.model,"deepseek/deepseek-v4.1-flash");
  assert.equal(body.stream,false);
  if(process.env.FIXTURE_FAULT==="billing" || (process.env.FIXTURE_FAULT==="unavailable" && !transient)){
    transient=true;
    const status=process.env.FIXTURE_FAULT==="billing"?402:503;
    log({mock:true,status});
    return Response.json({error:{message:status===402?"credit exhausted":"temporarily unavailable"}},{status});
  }
  const step=steps[turn++];
  assert.ok(step);
  const [name,args]=step;
  const usage={prompt_tokens:120,completion_tokens:10,prompt_tokens_details:{cached_tokens:20,cache_creation_tokens:0},cost:0.000012345};
  log({mock:true,model:body.model,effort:body.reasoning.effort,usage});
  const tc={id:"operation-"+turn,type:"function",function:{name,arguments:JSON.stringify(args)}};
  return Response.json({
    id:`synthetic-${index}-${turn}`, model:body.model,
    choices:[{finish_reason:"tool_calls",message:{role:"assistant",content:"",tool_calls:[tc]}}],usage,
  });
};
