// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Review the two supplementary tracks. The separate soak reviewer checks
// the common observation interval and the access-control evidence.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [directory,mode]=process.argv.slice(2);
assert(directory && ["smoke","month"].includes(mode) && process.argv.length===4);
const month=mode==="month";
const hour=3_600_000;
function records(name) {
  const rows=readFileSync(join(directory,name+".jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
  let previous=0;
  for(const row of rows) {
    const time=Date.parse(row.utc);
    assert(time>=previous && new Date(time).toISOString()===row.utc);
    previous=time;
  }
  return rows;
}
const learning=records("learning");
assert.deepEqual(learning.map(r=>r.phase),["control","feedback","restart",...(month?["day7","day30"]:[]),"paused"]);
for (const row of learning) {
  assert.equal(row.cases,100);
  assert.equal(row.recognized,["control","paused"].includes(row.phase)?0:100);
  assert.equal(row.fetchAttempts,0);
  assert.equal(row.wrongTransfer,0);
  if(row.phase.startsWith("day")) {
    const elapsed=Date.parse(row.utc)-Date.parse(learning[1].utc);
    const target=Number(row.phase.slice(3))*24*hour;
    assert(elapsed>=target && elapsed<=target+hour,"Missing or late retention measurement");
  }
}
const company=records("company");
assert.equal(company.length,month?721:2);
for(const [i,row] of company.entries()) {
  assert.equal(row.kind,"company");
  assert.equal(row.phase,i===company.length-1?"complete":"observed");
  assert.equal(row.sample,i);
  assert.equal(row.month,month);
  assert.equal(row.accounts,50);
  assert.equal(row.groups,5);
  assert.equal(row.requests,113+57*i);
  assert.equal(row.denied,4+3*i);
  assert.equal(row.restarts,month?Math.floor(i/24):i);
  assert(Number.isSafeInteger(row.elapsedMs) && row.elapsedMs>=0);
  if(month) {
    assert(row.elapsedMs>=i*hour && row.elapsedMs<i*hour+360000);
    const wall=Date.parse(row.utc)-Date.parse(company[0].utc);
    assert(Math.abs(wall-i*hour)<360000);
  }
}
console.log(JSON.stringify({mode,corrections:100,phases:learning.map(r=>r.phase),lastSample:company.at(-1)}));
