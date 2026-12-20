// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {readFileSync,writeFileSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {isolate} from "./local-only.mjs";
import assert from "node:assert/strict";
import {checkCases,collect,fixtureDigests,revision} from "./reference.mjs";

isolate();
const bytes=readFileSync(new URL("reference-6247020.json",import.meta.url));
const manifest=JSON.parse(readFileSync(new URL("manifest.json",import.meta.url),"utf8"));
assert.equal(manifest.revision,revision);
assert.equal(createHash("sha256").update(bytes).digest("hex"),manifest.referenceSha256);
const reference=JSON.parse(bytes);
assert.equal(reference.revision,revision);
assert.deepEqual(fixtureDigests(),reference.fixtureSha256,"Fixture changes require a separate reviewed comparison");
const {cases,observations}=await collect();
if (process.argv[2]) {
  const runId=randomUUID();
  const lines=Object.entries(cases).flatMap(([group,results])=>results.map(({id,ergebnis})=>JSON.stringify({
    runId,parentId:null,taskId:group+"/"+id,attemptId:runId+"/"+group+"/"+id,
    providerRequestId:null,version:manifest.version,reference:revision,verdict:ergebnis,
  })));
  writeFileSync(process.argv[2],lines.join("\n")+"\n",{flag:"wx",mode:0o600});
}
const count=checkCases(reference.passing,cases);
assert.ok(count>=181);
// The pinned reference counted 64 ORM calls across 16 questions but divided
// by all 18 fixtures, including two reserved for graph integration. Compare
// counts on the original denominator without modifying the frozen record.
const memoryFixtures=JSON.parse(readFileSync(new URL("../fixtures/memory.json",import.meta.url),"utf8"));
const offlineQuestions=memoryFixtures.filter(item=>!item.nurIntegration).length;
assert.equal(offlineQuestions,reference.passing.memory.length);
assert.equal(cases.memory.length,offlineQuestions);
assert.ok(observations.memory["All database calls per offline case"]<=7);
assert.equal(observations.memory["Correct abstention"],1);
assert.equal(observations.memory["Incorrect first result"],0);
assert.equal(observations.memory["Missing first result"],0);
for (const [group, values] of Object.entries(reference.observations)) {
  for (const [key,expected] of Object.entries(values)) {
    const actual=observations[group][key];
    if (key==="DB-Abfragen je Frage") {
      const historicalCalls = expected*memoryFixtures.length;
      assert.equal(historicalCalls,64);
      assert.ok(Number.isFinite(actual)&&actual*offlineQuestions<=historicalCalls,"Memory query count increased");
    }
    else if (key==="Fälle") assert.ok(actual>=expected);
    else assert.equal(actual,expected,`${group} / ${key}`);
  }
}
console.log(`PASS ${count} offline behavior checks against ${revision.slice(0,7)} (no paid models)`);
