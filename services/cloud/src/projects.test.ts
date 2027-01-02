// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { projectName, projectProgram } from "./project-program";
import { decision, signature, stalled, projectPrompt } from "./project-agent";
import { github, selectedFiles, review, shallowRequest, unpack, validRef, validRepo } from "./project-git";

function fixture(t:import("node:test").TestContext) {
  const cwd=mkdtempSync(join(tmpdir(),"lukas-project-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const run=(action:string,data:string|Buffer="",args:string[]=[],name="demo")=>
    spawnSync("python3",["-I","-c",projectProgram,action,name,randomUUID(),...args],{cwd,input:data,encoding:"utf8",timeout:10000});
  const ok=(...args:Parameters<typeof run>)=>{
    const r=run(...args);
    assert.equal(r.status,0,r.stderr);
    return r.stdout.trim();
  };
  return {cwd,run,ok};
}

test("project names and GitHub destinations reject paths, refs and URLs",()=>{
  for(const s of ["","..","../a","a/b","a\n","a;echo","-c","💧"]) assert.ok(!projectName(s));
  for(const s of ["-c","..","a..b","a/.git","a.lock","x@{1}","bad\nname"]) assert.ok(!validRef(s));
  for(const s of ["https://example.org","a/..","o/x/y","org/a?","a@b/c"]) assert.ok(!validRepo(s));
  assert.ok(validRepo("test-org/my_repo")&&validRef("feature/ui")&&projectName("code-01"));
});

test("nested edit checks the exact revision and a snapshot restores into a new project",t=>{
  const {ok,run,cwd}=fixture(t);
  ok("create");
  const name="src/a.txt";
  const sha=ok("edit",JSON.stringify({name,source:"first"}));
  assert.deepEqual(JSON.parse(ok("open",JSON.stringify({name}))),{name,text:"first",sha});
  const snapshot=ok("snapshot");
  ok("edit",JSON.stringify({name,source:"second",sha}));
  assert.notEqual(run("edit",JSON.stringify({name,source:"third",sha})).status,0);
  assert.notEqual(run("restore","",[snapshot,"demo"]).status,0);
  ok("restore","",[snapshot,"copy"]);
  assert.equal(readFileSync(join(cwd,"projects/copy",name),"utf8"),"first");
  assert.equal(readFileSync(join(cwd,"projects/demo",name),"utf8"),"second");
  symlinkSync(cwd,join(cwd,"projects/demo/outside"));
  for (const path of ["outside/file","../file","/tmp/file",".git/hooks/test"])
    assert.notEqual(run("edit",JSON.stringify({name:path,source:"third"})).status,0);
});

test("terminal keeps files and returns failed test exit codes, setup reads manifests as data",t=>{
  const {ok,run,cwd}=fixture(t);
  ok("create");
  assert.equal(run("terminal","printf hello > a; exit 7").status,7);
  assert.equal(ok("terminal","cat a"),"hello");
  writeFileSync(join(cwd,"projects/demo/package.json"),JSON.stringify({dependencies:{lit:"^3.0.0"},scripts:{postinstall:"exit 8"}}));
  assert.deepEqual(JSON.parse(ok("setup")).npm,["lit@^3.0.0"]);
});

test("real shallow pack from local git, untracked, changed and removed files, no remote access",t=>{
  const {cwd,ok}=fixture(t);
  const git=(...args:string[])=>execFileSync("git",args,{cwd,encoding:"utf8"}).trim();
  git("init","-q");
  for(const text of ["before","after"]) {
    writeFileSync(join(cwd,"a"),text);
    writeFileSync(join(cwd,"b"),text);
    git("add","a","b");
    git("-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm",text);
  }
  const commit=git("rev-parse","HEAD");
  const wire=execFileSync("git",["upload-pack","--stateless-rpc","."],{cwd,input:shallowRequest(commit),stdio:["pipe","pipe","pipe"]});
  assert.equal(ok("checkout",unpack(wire,commit),[commit]),commit);
  assert.equal(ok("terminal","git rev-parse HEAD"),commit);
  ok("terminal","echo changed > a; rm b; echo added > c");
  const raw=ok("export","",[commit]);
  const {tree}=review({repo:"testing/demo",base:"main",commit},"lukas/test",raw);
  assert.deepEqual(tree.map(x=>x.path),["a","b","c"]);
  assert.equal(tree[1].sha,null);
});
const origin={repo:"testing/demo",base:"main",commit:"a".repeat(40)}, branch="lukas/feature";
const files=JSON.stringify([{path:"a.txt",mode:"100644",content:"hello"}]);
test("GitHub creation is pinned to the reviewed content and destination",async()=>{
  const {hash}=review(origin,branch,files);
  const events:string[]=[];
  const mock:typeof fetch=async(url,init)=>{
    assert.equal(init?.redirect,"error");
    const path=new URL(String(url)).pathname;
    events.push(path);
    if(path.endsWith("heads/main")) return Response.json({ref:"refs/heads/main",object:{sha:origin.commit}});
    if(path.endsWith(origin.commit)) return Response.json({tree:{sha:"b".repeat(40)}});
    if(path.endsWith("/trees")) return Response.json({sha:"c".repeat(40)});
    if(path.endsWith("/commits")) return Response.json({sha:"d".repeat(40)});
    if(path.endsWith("/refs")||path.endsWith(branch)) return Response.json({ref:"refs/heads/"+branch,object:{sha:"d".repeat(40)}});
    assert.ok(path.endsWith("/pulls"));
    assert.equal(JSON.parse(String(init?.body)).draft,true);
    return Response.json({head:{sha:"d".repeat(40)},draft:true,number:4});
  };
  const git=github(origin.repo,"x".repeat(30),new AbortController().signal,mock);
  await assert.rejects(git.publish(origin,branch,files.replace("hello","bye"),hash));
  await assert.rejects(git.publish(origin,"lukas/other",files,hash));
  assert.equal(events.length,0);
  assert.equal(await git.publish(origin,branch,files,hash),"https://github.com/testing/demo/pull/4");
  assert.equal(events.length,7);
});

test("review rejects suspicious exports, invalid packs and oversized streams",async()=>{
  for(const path of ["../a",".env","foo/.git/config",".github/workflows/test.yml","id_rsa","a.pem"])
    assert.throws(()=>review(origin,branch,files.replace("a.txt",path)));
  assert.throws(()=>unpack(Buffer.from("bad"),origin.commit));
  const {bounded}=await import("./project-git");
  await assert.rejects(bounded(new Response("abcdef"),5));
});

test("package lock versions are preferred and scripts are never executed during detection",t=>{
  const {ok,cwd}=fixture(t);
  ok("create");
  const directory=join(cwd,"projects/demo");
  writeFileSync(join(directory,"package.json"),JSON.stringify({dependencies:{lit:"^3.0.0"},scripts:{postinstall:"touch unexpected"}}));
  writeFileSync(join(directory,"package-lock.json"),JSON.stringify({packages:{"node_modules/lit":{version:"3.1.1"}}}));
  assert.deepEqual(JSON.parse(ok("setup")).npm,["lit@3.1.1"]);
  assert.throws(()=>readFileSync(join(directory,"unexpected")));
});

test("interactive Bash receives input and returns output via a local pseudo-terminal",t=>{
  const {ok}=fixture(t);
  ok("create");
  assert.match(ok("interactive","echo $((10 + 32))\nexit\n"),/42/);
});

test("parallel working copies include local changes and never alter the source index",t=>{
  const {ok,run}=fixture(t);
  ok("create");
  ok("terminal","echo hello > tracked; git add tracked; git commit -qm base; echo changed > tracked; echo 'new' > new.txt");
  for(const name of ["task-a","task-b"])ok("worktree","",["demo"],name);
  assert.equal(ok("terminal","cat tracked new.txt; echo edited > tracked",[],"task-a"),"changed\nnew");
  assert.equal(ok("terminal","cat tracked",[],"task-b"),"changed");
  assert.equal(ok("terminal","cat tracked; git diff --cached --name-only"),"changed");
  assert.notEqual(run("worktree","",["demo"],"task-a").status,0);
});
test("independent archive restores project sources into a fresh Git repo without overwrites",t=>{
  const {ok,run}=fixture(t);
  ok("create");
  ok("terminal","mkdir -p src node_modules; echo hello > src/one; echo module > node_modules/pkg");
  const data=Buffer.from(ok("archive"),"base64");
  assert.notEqual(run("unarchive",data).status,0);
  ok("unarchive",data,[],"recovered");
  assert.equal(ok("terminal","cat src/one; test ! -f node_modules/pkg; git status --short",[],"recovered"),"hello");
  assert.notEqual(run("unarchive",Buffer.from("invalid"),[],"bad").status,0);
  assert.notEqual(run("preview","",["../other.html"]).status,0);
});
test("publish confirmation binds the selected files, including removals",()=>{
  const raw=JSON.stringify([{path:"x",mode:"100644",content:"hello"},{path:"y",remove:true}]);
  const origin={repo:"a/b",base:"main",commit:"b".repeat(40)};
  const subset=selectedFiles(raw,'["y"]');
  assert.equal(review(origin,"lukas/fix",subset).tree.length,1);
  assert.notEqual(review(origin,"lukas/fix",subset).hash,review(origin,"lukas/fix",raw).hash);
  for(const paths of ['["z"]','["x","x"]','[]'])assert.throws(()=>selectedFiles(raw,paths));
});
test("autonomy accepts only project actions, keeps bounded evidence and stops repeated commands",()=>{
  const op=decision('{"kind":"terminal","source":"npm test","checkpoint":"test"}');
  const hash=signature(op);
  assert.ok(stalled([hash,"other",hash],hash));
  assert.ok(!stalled([hash],hash));
  assert.equal(signature({...op,checkpoint:"new"}),hash);
  for(const invalid of [{...op,kind:"publish"},{...op,kind:"worktree"},{...op,approved:true},{...op,source:""}])
    assert.throws(()=>decision(JSON.stringify(invalid)));
  const context=projectPrompt("goal","state",Array(500).fill("evidence"),Array(600).fill("note"));
  assert.equal(JSON.parse(context[1]!.content).recent.length,6);
  assert.equal(JSON.parse(context[1]!.content).previousProjectNotes.length,3);
});
