// SPDX-License-Identifier: AGPL-3.0-only
// In-memory only. Load the repository schema and query paths with no network
// clients or provider credentials. Never open a configured database.
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { evaluate } from "./check-memory-context.mjs";

delete process.env.VOYAGE_API_KEY;
delete process.env.QA_OUTPUT;
delete process.env.LUKAS_PROJECTS;
delete process.env.LUKAS_PROJEKTE;
process.env.DATABASE_URL="postgres://invalid.invalid/memory_guard_"+"0".repeat(32);
const storage=await PGlite.create({extensions:{pg_trgm}});
const root=resolve("../../lib/db");
const dir=mkdtempSync(join(process.cwd(),".local-tests-"));
const stub=join(dir,"database.ts");
const bundle=join(dir,"memory.mjs");
const journal=JSON.parse(readFileSync(join(root,"migrations/meta/_journal.json"),"utf8"));
try {
  for (const {tag} of journal.entries) {
    await storage.exec(readFileSync(join(root,"migrations",tag+".sql"),"utf8"));
  }
  globalThis.__localMemoryDb=storage;
  globalThis.fetch=()=>{throw new Error("Unexpected network request");};
  writeFileSync(stub,[
    'import {drizzle} from "drizzle-orm/pglite";',
    'export * from '+JSON.stringify(join(root,"src/schema/index.ts"))+';',
    'export const pool=globalThis.__localMemoryDb;',
    'export const db=drizzle(pool);',
    'export const logger={info(){},debug(){},warn(){},error(){}};',
    'export const operatorName=()=>"Test user";'
  ].join("\n"));
  const imports=["ai/result-store","memory-retrieval","memory-writer","memory-evidence","conversation-memory","project-context","memory-relevance"];
  await build({
    stdin:{contents:imports.map(name=>'export * from "./src/lib/'+name+'";').join("\n"), loader:"ts",resolveDir:process.cwd()},
    bundle:true,outfile:bundle,platform:"node",format:"esm",external:["drizzle-orm","drizzle-zod","zod"],
    plugins:[{name:"in-memory",setup(b){b.onResolve({filter:/^@workspace\/db$|(^|\/)(?:logger|operator)$/},()=>({path:stub}));}}],
  });
  const api=await import(pathToFileURL(bundle));
  const {searchMemory, memoryContextFor}=api;
  await evaluate(storage,searchMemory,memoryContextFor);
  console.log("PASS existing local memory regressions and "+journal.entries.length+" schema migrations");
  const clear=async()=>storage.exec("TRUNCATE lukas_memories, lukas_claims, lukas_episodes, lukas_conversations RESTART IDENTITY CASCADE");
  const save=(content,category="fact")=>storage.query(
    "INSERT INTO lukas_memories(content,category,importance,created_at) VALUES($1,$2,7,current_date)",[content,category]);
  await clear();
  await save("Project Aurora stores artifacts in /Data/Release");
  await save("Project Aurora stores artifacts in /data/release");
  const paths = await searchMemory("Project Aurora artifacts", 6);
  for (const path of ["/Data/Release", "/data/release"]) {
    assert.ok(paths.some(hit => hit.text.includes(path)), "case-sensitive path " + path);
  }
  await clear();
  const observe = (subject, sourceId, value = "blue") => api.upsertClaim({
    subject, sourceId, value, predicate: "colour", sourceType: "fixture",
    confidence: 0.4, evidenceLevel: 4,
  });
  for (const [subject, first, second] of [
    ["missing", undefined, undefined], ["blank", "  ", "B"], ["unknown", "A", undefined],
    ["same", " A ", "A"], ["late", undefined, "A"],
  ]) {
    await observe(subject, first);
    const item = await observe(subject, second);
    assert.deepEqual([item.status, item.evidenceLevel, item.corroborations, item.confidence],
      ["unverified", 2, 1, 0.4], subject);
  }
  await observe("distinct", "A");
  const supported = await observe("distinct", "B");
  assert.deepEqual([supported.status, supported.evidenceLevel, supported.corroborations],
    ["corroborated", 3, 2]);
  for (const id of ["B", "A", undefined, "C"]) {
    const repeat = await observe("distinct", id);
    assert.equal(repeat.corroborations, 2);
    assert.equal(repeat.confidence, supported.confidence);
  }
  await api.verifyClaim(supported.id);
  const verified = await observe("distinct", "B");
  assert.deepEqual([verified.status, verified.evidenceLevel, verified.confidence], ["verified", 4, 0.95]);
  await observe("conflict", "A");
  await observe("conflict", "B", "red");
  const conflict = await observe("conflict", "C", "red");
  assert.equal(conflict.status, "contradicted");
  assert.equal(conflict.corroborations, 1);
  console.log("PASS missing and repeated sources, evidence cap, verification and conflicts");
  await clear();
  const question="Do we have a decision for PR #72?";
  await save("Issue 72 was discussed yesterday.");
  await save("PR #721 was closed.");
  assert.deepEqual(await searchMemory(question),[]);
  assert.equal(api.relevantEnough(question,"Issue 72",0.99),false);
  assert.equal(api.identityConstraint("What is Mrs. Yun's deadline?")("Ms. Yun: Monday"),true);
  assert.equal(api.identityConstraint("What is Mrs. Yun's deadline?")("Ms. Yung: Monday"),false);
  const url=api.identityConstraint("Review https://github.com/acme/demo/pull/72");
  assert.ok(url("https://github.com/acme/demo/pull/72/files"));
  for (const other of ["https://github.com/x/demo/pull/72","https://github.com/acme/demo/issues/72",
    "https://not.github.com/acme/demo/pull/72","PR 72","https://github.com/acme/demo/pull/720"]) assert.ok(!url(other),other);
  const detail="Pull request 72 was postponed by the review board.";
  await save("Opening notes "+"📑".repeat(900)+" "+detail+" "+("extra ".repeat(600))+"Correction: new deadline Friday.","moltbook");
  const answer=await memoryContextFor(question);
  assert.ok(answer.includes(detail) && answer.includes("FREMDE QUELLE") && answer.includes("Friday"));
  assert.ok(!answer.includes("721") && !answer.includes("Issue 72"));
  assert.ok(answer.length<=1402 && answer.isWellFormed());
  assert.equal((await searchMemory("PR-72"))[0].kind,"memory");
  assert.ok((await searchMemory("Issue 72"))[0].text.includes("discussed"));
  assert.equal(api.boundedMemory([{text:"A"},{text:"B"}],7),"- A\n- B");
  console.log("PASS exact references, person boundaries, role labels, long excerpts and final corrections");
  await clear();
  const comparison = "Compare PR 41 and PR 89.";
  await save("PR 89 awaiting independent review.");
  await storage.exec("UPDATE lukas_memories SET importance=3");
  for (let i=0;i<8;i++) await save("PR 41 patch note "+i+".");
  const pair = await searchMemory(comparison,2);
  assert.ok(pair.some(h=>h.text.includes("PR 89")), "a second requested reference must survive repeated notes for the first");
  assert.ok(pair.some(h=>h.text.includes("PR 41")));
  const refill = await api.memoryContextOhne(comparison,2,new Set([pair.find(h=>h.text.includes("PR 41")).id]));
  assert.ok(refill.includes("PR 41") && refill.includes("PR 89"), "refill after removing a duplicate");
  assert.equal((await searchMemory("Compare PR 41 and Issue 89",2)).some(h=>h.text.includes("PR 89")),false);
  assert.ok(!api.projektGedachtnis(comparison,pair).includes("Referenzen fehlen"));
  const incomplete=api.projektGedachtnis(comparison,pair.filter(h=>h.text.includes("PR 41")));
  assert.match(incomplete,/Referenzen fehlen/);
  const clipped=api.projektGedachtnis(comparison,pair.map(h=>({...h,text:h.text+" details".repeat(65)})),720);
  assert.ok(clipped.includes("Referenzen fehlen") && clipped.length<=720);
  assert.equal(api.projektGedachtnis(comparison,[]),"");
  const q2="Check PR 41 (https://github.com/acme/demo/pull/41)";
  assert.ok(!api.identityConstraint(q2)("PR 41 in https://github.com/acme/wrong/pull/41"));
  assert.ok(api.identityConstraint(q2)("https://github.com/acme/demo/pull/41"));
  console.log("PASS multi-record comparisons, partial coverage and qualified references");
  await clear();
  await storage.exec("INSERT INTO lukas_conversations(title) VALUES('private test')");
  const statement="PR 41 is approved for Tuesday";
  const record=async (role,content)=>storage.query("INSERT INTO lukas_messages(conversation_id,role,content) VALUES (1,$1,$2)",[role,content]);
  await record("user",statement);
  await api.rememberUserMessage(statement);
  await api.rememberAssistantMessage("Correction for PR 41, the archive says Thursday.");
  assert.equal((await searchMemory("Status of PR 41?")).filter(h=>h.text.includes(statement)).length,1);
  await api.rememberUserMessage(statement,"voice");
  const evidence=await searchMemory("Status of PR 41?");
  assert.equal(evidence.filter(h=>h.text.includes(statement)).length,2, "one canonical chat and one independent voice record");
  assert.ok(evidence.some(h=>h.text.includes("Original-Chat") && h.text.includes("Tuesday")));
  assert.ok(evidence.some(h=>h.text.includes("Thursday")));
  console.log("PASS only exact dashboard copies collapse, with original speaker and correction preserved");
  const weak={kind:"memory", id:1, text:"Frau Novak hat einen Eintrag zur Postanschrift. ".repeat(48)};
  const strong={kind:"memory", id:2, text:"Frau Novak hat einen Eintrag zum Liefertermin. ".repeat(30)};
  const caution=api.projektGedachtnis("Welchen Liefertermin hat Frau Novak?",[weak,strong],1500);
  assert.ok(caution.length<=1500 && caution.includes("Teiltreffer"));
  assert.ok(caution.includes("Postanschrift") && !caution.includes("Liefertermin"));
  assert.ok(!api.projektGedachtnis("Welchen Liefertermin hat Frau Novak?",[strong],1500).includes("Teiltreffer"));
  console.log("PASS a dropped source cannot remove the partial-evidence warning");
  await clear();
  const ask="Wie lautet die Lieferadresse für Auftrag BA-19001?";
  await storage.exec("INSERT INTO lukas_conversations(title) VALUES('private test')");
  const {rows:[{id}]}=await storage.query("INSERT INTO lukas_messages(conversation_id,role,content) VALUES (1,'user',$1) returning id",[ask]);
  await api.rememberUserMessage(ask);
  await api.withResultStore(async()=>{
    api.markCurrentInput(id,"Test user",ask);
    assert.deepEqual(await searchMemory(ask),[]);
    assert.equal(await memoryContextFor(ask),"");
    assert.ok(await api.withResultStore(async()=>(await searchMemory(ask)).length>0));
    await save("Die Lieferadresse für Auftrag BA-19001 ist Lindenweg 6.");
    const hits=await searchMemory(ask);
    assert.equal(hits.length,1);
    assert.ok(hits[0].text.includes("Lindenweg"));
  });
  assert.equal((await storage.query("SELECT COUNT(*)::int AS n FROM lukas_messages")).rows[0].n,1);
  assert.ok((await searchMemory(ask)).length>1);
  console.log("PASS just-inserted user message is not corroboration. Stored history and other scopes intact.");
  await clear();
  const claim=(value,status)=>storage.query("INSERT INTO lukas_claims(subject,predicate,value,confidence,status,evidence_level,source_type,observed_at) VALUES('winterberg','adresse',$1,0.9,$2,2,'chat',current_date)",[value,status]);
  await claim("retired value","retracted");
  await claim("confirmed value","verified");
  let hits=await searchMemory("Was weißt du über Winterberg?");
  assert.ok(!hits.some(h=>h.text.includes("retired value")));
  assert.equal(hits.filter(h=>h.text.includes("confirmed value")).length,1);
  await claim("second value","contradicted");
  hits=await searchMemory("Was weißt du über Winterberg?");
  assert.ok(hits.some(h=>h.text.includes("second value") && h.text.includes("WIDERSPRÜCHLICH")));
  assert.ok(api.formatClaim({status:"retracted",observedAt:new Date(),confidence:0}).includes("ZURÜCKGEZOGEN"));
  console.log("PASS retraction, graph identity, one rendering per claim and explicit contradictions");
  // The fake embedding only supplies meaning. No keyword, graph edge or
  // recent copy can retrieve the old note after the candidate window fills.
  await clear();
  process.env.VOYAGE_API_KEY="offline-fixture";
  let calls=0;
  globalThis.fetch=async url=>{
    assert.equal(url,"https://api.voyageai.com/v1/embeddings");
    calls++;
    return Response.json({data:[{embedding:[1,0]}]});
  };
  await storage.exec(`INSERT INTO lukas_memories(content,category,importance,embedding,created_at)
    VALUES ('The automobile needs maintenance','fact',8,'[1,0]',now()-interval '1 day')`);
  for (const [added,total] of [[0,0],[499,499],[1,500],[9500,10000]]) {
    await storage.exec(`INSERT INTO lukas_memories(content,category,importance,embedding,created_at)
      SELECT 'Piano '||i,'fact',5,'[0,1]',now() FROM generate_series(1,${added}) i`);
    const match=await searchMemory("car repairs");
    assert.ok(match.some(m=>m.text.includes("automobile")), "semantic recall behind "+total+" newer rows");
  }
  await storage.exec(`UPDATE lukas_memories SET gueltig_bis=now() WHERE content LIKE 'The automobile%';
    INSERT INTO lukas_memories(content,category,importance,embedding)
    VALUES ('Different dimensions','fact',7,'[1,0,0]'), ('Zero vector','fact',7,'[0,0]')`);
  assert.deepEqual(await searchMemory("car repairs"),[]);
  assert.equal(calls,5);
  console.log("PASS semantic-only recall through 10,000 newer rows, retirement and dimension isolation");
} finally {
  delete globalThis.__localMemoryDb;
  await storage.close();
  rmSync(dir,{recursive:true,force:true});
}
