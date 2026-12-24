// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,statSync,rmSync,chmodSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepare,tenantProject} from "./tenant.mjs";

test("isolated project, required private settings and no inherited shared env",()=>{
  const text=tenantProject("north",9091,17);
  for (const fragment of ["name: lukas-tenant-north","127.0.0.1:9091:8080",'ENTERPRISE_ACCOUNT_LIMIT: "17"',
    'LUKAS_REQUIRE_MODEL_BUDGET: "true"', "path: ./private.env","required: true","ENTERPRISE_ISOLATED_DB"])
    assert.ok(text.includes(fragment));
  assert.doesNotMatch(text,/\.env\.enterprise|external:|127.0.0.1:8081:/);
});
test("reject path-like or ambiguous identifiers and unbounded config",()=>{
  for (const id of ["","../test","a/b","a.b","-test","north_south","ABC","a\n","a".repeat(32)])
    assert.throws(()=>tenantProject(id,9200,5));
  for (const bad of [0,-1,1.5,NaN,Infinity,"80",Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>tenantProject("a",bad,5));
    assert.throws(()=>tenantProject("a",9200,bad));
  }
});
test("preparation never overwrites customer settings",()=>{
  const root=mkdtempSync(join(tmpdir(),"lukas-tenants-"));
  try {
    const dir=prepare(root,"east",9092,8);
    const file=join(dir,"private.env");
    assert.equal(statSync(file).mode&0o777,0o600);
    writeFileSync(file,"SYNTHETIC=true");
    assert.throws(()=>prepare(root,"east",9093,2));
    assert.equal(readFileSync(file,"utf8"),"SYNTHETIC=true");
    chmodSync(root,0o755);
    assert.throws(()=>prepare(root,"west",9094,2));
  } finally {rmSync(root,{recursive:true,force:true})}
});
