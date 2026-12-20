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
// The historical query metric counts ORM calls only. With the new raw-SQL
// counter, the pinned 6247020 fixture uses four ORM + three pool calls.
assert.ok(observations.memory["All database calls per offline case"]<=7);
for (const [group, values] of Object.entries(reference.observations)) {
  for (const [key,expected] of Object.entries(values)) {
    const actual=observations[group][key];
    if (key==="DB-Abfragen je Frage") assert.ok(Number.isFinite(actual)&&actual<=expected,"Memory query count increased");
    else if (key==="Fälle") assert.ok(actual>=expected);
    else assert.equal(actual,expected,`${group} / ${key}`);
  }
}
console.log(`PASS ${count} offline behavior checks against ${revision.slice(0,7)} (no paid models)`);
