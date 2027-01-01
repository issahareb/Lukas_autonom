// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectTools, inventory, inventoryCommand, requirement, requirements } from "../lib/lukas-core/src/agent/skill-requirements.ts";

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
