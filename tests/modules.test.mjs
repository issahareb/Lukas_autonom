// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { definitions, moduleFor, parseModules, coreTools, moduleRevision, toolEnabled } from "../artifacts/api-server/src/lib/modules.ts";
import { cloudModules, available, paths } from "../services/cloud/src/modules.ts";
import { parseSensitiveProfile, profileBlocks } from "../artifacts/api-server/src/lib/sensitive-profile.ts";
import { enabledAdapters } from "../artifacts/api-server/src/lib/optional-tools.ts";

test("static selectors, no paths or partial configuration", () => {
  for (const [select, names] of [[parseModules, Object.keys(definitions)], [cloudModules, Object.keys(paths)]]) {
    assert.deepEqual([...select(undefined)], names);
    assert.deepEqual([...select("all")], names);
    assert.deepEqual([...select("core")], []);
    assert.deepEqual([...select(" "+names.join(", ")+" ")], names);
    for(const k of names) {
      assert.deepEqual([...select(k)],[k]);
      for (const invalid of [""," ", k+",", k+","+k,"core,"+k,"../"+k,"constructor","ALL","all,"+k])
        assert.throws(() => select(invalid), /Invalid LUKAS/);
    }
  }
  assert.deepEqual([...enabledAdapters("none")],[]);
  assert.deepEqual([...enabledAdapters("trading, github")],["trading","github"]);
  assert.throws(()=>enabledAdapters("github,github"));
  assert.throws(()=>enabledAdapters("other"));
});
test("each tool belongs to exactly one handler", async () => {
  const seen = new Set(coreTools);
  for(const name of seen) assert.equal(toolEnabled(name),true);
  for(const [owner,names] of Object.entries(definitions)) {
    if (names.length) {
      const source = await import("node:fs/promises").then(fs=>fs.readFile("artifacts/api-server/src/lib/handler-"+owner+".ts","utf8"));
      for(const name of names) assert.ok(source.includes('"'+name+'"'), name);
    }
    for (const name of names) {
      assert.ok(!seen.has(name));
      seen.add(name);
      assert.equal(moduleFor(name),owner);
      assert.equal(toolEnabled(name), true);
    }
  }
  assert.equal(moduleRevision, Object.keys(definitions).sort().join(","));
  assert.equal(moduleFor("mcp__test__search"),"mcp");
  for (const name of ["mcp_","unknown","toString","", "phone"]) assert.equal(toolEnabled(name),false);
});
test("profile matrix",()=>{
  assert.equal(parseSensitiveProfile("broker"),"broker");
  assert.equal(parseSensitiveProfile(undefined),"legacy");
  for (const bad of ["","legacy","all","wallet,browser"]) assert.throws(()=>parseSensitiveProfile(bad));
  for (const name of ["none","browser","sandbox","wallet","legacy"]) {
    if(name!=="legacy") assert.equal(parseSensitiveProfile(name),name);
    for(const [key,allowed] of Object.entries({execute_on_host:"",browser_do:"browser",browser_uebergabe:"browser",wallet:"wallet",execute_command:"sandbox",reset_sandbox:"sandbox"}))
      assert.equal(profileBlocks(key,name),name!=="legacy" && allowed!==name);
    assert.equal(profileBlocks("read_usage",name),false);
  }
});
test("cloud tools",()=>{
  for (const key of ["fetch_url","web_search","computer_run","computer_download","save_memory","forget_memory","search_memory","plan_job","list_jobs","delete_job"]) assert.ok(available(key));
  assert.equal(available("unknown"),false);
});
for (const selection of ["core","github,trading","browser","phone,sms","mcp"]) test("fresh process "+selection,()=>{
  const processResult = spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`
    import * as api from "./artifacts/api-server/src/lib/modules.ts";
    import * as cloud from "./services/cloud/src/modules.ts";
    import assert from "node:assert/strict";
    const selected = process.env.LUKAS_MODULES.split(",");
    for(const [key,tools] of Object.entries(api.definitions))
      for(const tool of tools) assert.equal(api.toolEnabled(tool),selected.includes(key) && key!=="trading");
    assert.equal(api.toolEnabled("mcp__x"),selected.includes("mcp"));
    assert.ok(api.toolEnabled("save_memory"));
    assert.equal(cloud.available("web_search"),false);
    assert.equal(cloud.available("computer_download"),false);
    assert.equal(cloud.available("computer_run"),process.env.LUKAS_CLOUD_MODULES==="computer");
  `],{env:{...process.env,LUKAS_MODULES:selection,LUKAS_OPTIONAL_TOOLS:"github",LUKAS_CLOUD_MODULES: selection==="core"?"core":"computer"},encoding:"utf8"});
  assert.equal(processResult.status,0,processResult.stderr);
});

import { buildSelection, omitImport, moduleBuild } from "../artifacts/api-server/build-modules.mjs";
test("distribution selection can remove entry points without hiding unrelated imports",async()=>{
  assert.equal(buildSelection(),undefined);
  assert.deepEqual([...buildSelection(" phone, sms ")],["phone","sms"]);
  for(const raw of ["","all,phone","core,phone","x,x","../mail","1"])assert.throws(()=>buildSelection(raw));
  const core=buildSelection("core"), phone=buildSelection("phone"), sms=buildSelection("sms");
  for(const [group,tools] of Object.entries(definitions)) if(tools.length){
    const from="/src/lib/lukas-tools.ts",target="./handler-"+group;
    assert.equal(omitImport(core,from,target),true);
    assert.equal(omitImport(buildSelection(group),from,target),false);
    assert.equal(omitImport(undefined,from,target),false);
    assert.equal(omitImport(core,"/src/lib/mcp.ts",target),false);
  }
  for(const [from,target] of [["/src/app.ts","./routes/phone"],["/src/routes/index.ts","./phone"]]){
    assert.ok(omitImport(core,from,target));
    assert.ok(!omitImport(phone,from,target));
    assert.ok(!omitImport(sms,from,target));
  }
  assert.ok(omitImport(core,"/src/app.ts","./routes/whatsapp"));
  assert.ok(omitImport(core,"\\src\\routes\\index.ts","./browser-view"));
  assert.ok(!omitImport(core,"/src/routes/index.ts","./health"));
  let resolve,load;
  moduleBuild("core").setup({onResolve:(_,fn)=>resolve=fn,onLoad:(_,fn)=>load=fn});
  const args={importer:"/src/lib/lukas-tools.ts",path:"./handler-phone"};
  assert.equal(resolve({...args,kind:"import-statement"}),undefined);
  assert.deepEqual(resolve({...args,kind:"dynamic-import"}),{namespace:"omitted",path:args.path});
  assert.match(load().contents,/Module absent/);
});
