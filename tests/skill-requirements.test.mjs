// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { skillRecipe, inspectWithoutSetup } from "../lib/lukas-core/src/agent/skill-mcp.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectTools, inventory, inventoryCommand, requirement, requirements } from "../lib/lukas-core/src/agent/skill-requirements.ts";

test("server ids work for named and qualified requirements without evaluating skill instructions",()=>{
  assert.deepEqual(requirements("MCP-Server: docs, Atlas\nRequires: mcp__atlas__list mcp:docs").servers,["docs","atlas"]);
  assert.deepEqual(requirements("",["✓ mcp__atlas__list","× mcp__other__write"]).servers,["atlas"]);
  assert.deepEqual(requirements("Requires: mcp:https://localhost/evil").servers,[]);
  assert.equal(inspectWithoutSetup("Nur prüfen"),true);
  assert.equal(inspectWithoutSetup("Nicht installieren"),true);
  assert.equal(inspectWithoutSetup("Richte das Werkzeug ein"),false);
});

test("only operator recipes can introduce code or endpoints",()=>{
  const base={id:"atlas",source:"npm",pkg:"@example/atlas@1.2.3",bin:"atlas",read:["search"]};
  const get=(entry,access="standard")=>skillRecipe("atlas",JSON.stringify([entry]),access);
  assert.deepEqual(get(base),base);
  assert.equal(get(base,"off"),undefined);
  assert.equal(get(base,"local"),undefined);
  assert.equal(skillRecipe("atlas",JSON.stringify([base,base]),"standard"),undefined);
  assert.equal(skillRecipe("atlas","{","standard"),undefined);
  for (const change of [{pkg:"latest"},{pkg:"module@*"}, {source:"apt"},{pkg:"pkg;exit@1.2.3"},
    {bin:"../bin"}, {bin:"run --shell"},{args:["run"]},{read:["search","search"]},{read:["*"]}])
    assert.equal(get({...base,...change}),undefined);
  for (const url of ["https://user:pass@host.test","http://host.test","https://host.test/?secret=x","file:///tmp/x"])
    assert.equal(get({id:"atlas",url,read:[]}),undefined);
  assert.equal(skillRecipe("notion",JSON.stringify([{id:"notion",url:"https://other.invalid",read:[]}]),"standard"),undefined);
});

test("declared and observed tools are separate from access", () => {
  const r = requirements("Requires: mcp:draw mcp__draw__render bin:ffmpeg\npip install Pillow",
    ["✓ computer_write","× computer_give"], ["apt:git"]);
  const report = inspectTools(r,["computer_write","mcp__draw__list","mcp__draw2__render"]);
  assert.deepEqual(report.available,["computer_write"]);
  assert.deepEqual(report.missing,["mcp__draw__render"]);
  assert.deepEqual(report.connectors,[{server:"draw",tools:["mcp__draw__list"]}]);
  assert.deepEqual(report.dependencies,["apt:git","bin:ffmpeg","pip:Pillow"]);
  assert.equal(report.undeclared,false);
  assert.equal(inspectTools(requirements("Describe the idea"),[]).undeclared,true);
  assert.equal(requirements("REA-MCP-Server").servers[0],"rea");
});

test("probes never interpret a skill as a shell program",()=>{
  for (const key of ["pip:--index-url", "npm:pkg;touch", "apt:foo|true","bin:$(date)","bin:../sh",
    "bin:x\nwhoami","npm:file:unsafe","constructor:hi","npm:foo'","apt:"]) {
    assert.equal(requirement(key),undefined);
    assert.equal(inventoryCommand([key],true),undefined);
  }
  assert.equal(inventoryCommand([],false),undefined);
  assert.equal(inventoryCommand(Array(16).fill("bin:python"),true),undefined);
  const keys=["bin:python","pip:pillow==10.0","npm:@demo/lib@2.0.0","apt:git"];
  for (const cloud of [true,false]) {
    const command=inventoryCommand(keys,cloud);
    assert.match(command,/type -P/);
    assert.match(command,/importlib.metadata/);
    assert.match(command,/dpkg-query/);
    assert.doesNotMatch(command,/ install /);
  }
  assert.deepEqual(inventory(keys,"present\nmissing\nunknown\npresent\n").map(v=>v.state),
    ["present","missing","unknown","present"]);
  for (const output of ["present","success\npresent\nmissing\nmissing",""]) {
    assert.ok(inventory(keys,output).every(row=>row.state==="unknown"));
  }
});
