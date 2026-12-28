// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Five disposable stores. The same test inputs run with no correction, a
// reviewed correction and suspended recall. Never generates a model answer.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const topics = ["invoices","dispatch","contracts","quotes","returns",
  "Rechnungen","Versand","Verträge","Angebote","Rückgaben"];
const names = ["cedar","birch","pine","hazel","violet","aspen","dahlia","clover","rose","willow",
  "iris","aster","sage","juniper","olive","beech","maple","peony","larch","elm"];
const aliases = ["Northport","Milltown","Bayside","Lakebridge","Starhill","Kingsford","Seaview","Dawnridge",
  "Westlake","Silvergate","Oldhaven","Hillcrest","Brookfield","Highland","Riverside","Eastgate",
  "Springvale","Clearwater","Moonrise","Newcastle"];
const dayMs = 86_400_000;
const long = process.argv[2] === "--month";
const worker = process.argv[2] === "worker";

if (!worker) {
  assert(process.argv.length === 2 || (long && process.argv.length === 3));
  const stores = [];
  const run = (phase, cohort) => {
    const report = runInFixture(stores[cohort], [
      "--import","tsx",fileURLToPath(import.meta.url),"worker",phase,String(cohort)
    ], {timeout: 180000});
    const result = JSON.parse(report.split("\n").find(s => s.startsWith('{"phase"')) ?? "null");
    assert.equal(result?.phase,phase);
    assert.equal(result?.cases,20);
    assert.equal(result?.cohort,cohort);
    return result;
  };
  async function allocate() {
    if (stores.length < 5) return withPostgres(async (_db, url) => {
      stores.push(url);
      await allocate();
    });
    function series(phase) {
      const results = stores.map((_,i) => run(phase,i));
      const total = field => results.reduce((sum,r) => sum + r[field],0);
      console.log(JSON.stringify({phase,utc:new Date().toISOString(),cases:total("cases"),
        recognized:total("recognized"),wrongTransfer:total("wrongTransfer"), fetchAttempts:total("fetchAttempts")}));
    }
    series("control");
    series("feedback");
    const learned = performance.now();
    series("restart");
    if (long) for (const days of [7,30]) {
      // Use monotonic time and short sleeps, below the Node timer maximum.
      while (performance.now()-learned < days*dayMs)
        await sleep(Math.min(60000, days*dayMs-(performance.now()-learned)));
      series("day"+days);
    }
    series("paused");
  }
  await allocate();
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  const phase = process.argv[3], cohort = Number(process.argv[4]);
  assert(["control","feedback","restart","day7","day30","paused"].includes(phase));
  assert(Number.isInteger(cohort) && cohort>=0 && cohort<5);
  isolate();
  process.env.DATABASE_URL=url.href;
  process.env.NODE_ENV="production";
  process.env.LUKAS_PROJECTS=JSON.stringify(names.map((id,i)=>({id,aliases:[aliases[i]]})));
  let fetchAttempts=0;
  globalThis.fetch=async()=>{ fetchAttempts++; throw Error("No provider requests in feedback checks"); };
  const {pool}=await import("@workspace/db");
  const feedback=await import("../../src/lib/learning.ts");
  const {buildSystemPrompt}=await import("../../src/lib/system-prompt.ts");
  const q=(s,a)=>pool.query(s,a);
  const cases=names.map((name,i)=>{
    const topic=topics[(i+cohort)%topics.length];
    const marker="RuleMarker"+String.fromCharCode(65+cohort,65+i);
    return {i,name,topic,marker, task:aliases[i]+" "+topic, note:name+" "+topic+" require "+marker+"."};
  });
  const expected= !["control","paused"].includes(phase);
  let recognized=0, wrongTransfer=0;
  try {
    if(phase==="control") await q("INSERT INTO lukas_conversations(id,title) VALUES (1,'Synthetic')");
    if(phase==="feedback") for(const item of cases) {
      const msg=(await q("INSERT INTO lukas_messages(conversation_id,role,content) VALUES (1,'assistant','Synthetic reply') RETURNING id")).rows[0];
      await feedback.recordRating({conversationId:1,messageId:msg.id,gut:false,notiz:item.note});
    }
    const {corrections}=await feedback.listReplyCorrections();
    assert.equal(corrections.length,phase==="control"?0:20);
    if(phase==="feedback" || phase==="paused") for(const c of corrections) {
      assert.ok(await feedback.setCorrectionRecall(c.id,phase==="paused"?"paused":"topic",c.revision));
    }
    async function markers(query) {
      const p=await buildSystemPrompt(query,{conversationId:1});
      return cases.filter(c=>p.includes(c.marker)).map(c=>c.marker);
    }
    for(const c of cases) {
      const match=await markers(c.task);
      const same=await markers(c.name+" "+c.topic);
      const other=await markers(aliases[(c.i+1)%20]+" "+c.topic+" require");
      recognized+=Number(match.includes(c.marker));
      wrongTransfer+=Number(other.includes(c.marker));
      assert.deepEqual(match,expected?[c.marker]:[],phase+" alias "+c.i);
      assert.deepEqual(same,expected?[c.marker]:[],phase+" literal "+c.i);
      assert(!other.includes(c.marker),phase+" wrong project "+c.i);
    }
    assert.equal(fetchAttempts,0);
    console.log(JSON.stringify({phase,cohort,cases:cases.length,recognized,wrongTransfer,fetchAttempts}));
  } finally {await pool.end();}
}
