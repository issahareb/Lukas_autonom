// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Write actions with permission against real PostgreSQL. ClickUp and the model provider are
 * replicated; Approval, Action Book (from the core), Locks and Runtime are real. Needs DATABASE_URL
 * on 127.0.0.1 and the built runtime bundle (node services/enterprise/build.mjs).
 */
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_URL;
assert.equal(new URL(url).hostname, "127.0.0.1");

// Replica model provider (responses API): first proposal, then answer.
const calls = [];
let completion="Vorschlag liegt zur Freigabe bereit.";
const provider = http.createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const p = JSON.parse(raw);
  calls.push(p);
  const done = p.input.some((i) => i.type === "function_call_output");
  const output = done
    ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text: completion, annotations: [] }] }]
    : [
        { type: "function_call", name: "propose_clickup_task", call_id: "a", arguments: JSON.stringify({ list_id: "111", name: "Angebot prüfen" }) },
        { type: "function_call", name: "propose_clickup_task", call_id: "b", arguments: JSON.stringify({ list_id: "111", name: "Zweiter Versuch" }) },
      ];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "r", object: "response", model: p.model, status: "completed", output, usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } }));
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "fixture";
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "http://127.0.0.1:" + provider.address().port + "/v1";
const runtime = await import("./dist/enterprise-runtime.mjs");
const { schema, createActions, KINDS } = await import("./actions.mjs");

const ns = "act_" + crypto.randomBytes(5).toString("hex");
const admin = new pg.Client({ connectionString: url });
admin.on("error", () => {});
await admin.connect();
const pool = new pg.Pool({ connectionString: url, max: 6, options: "-c search_path=" + ns });
pool.on("error", () => {});
const q = (sql, args) => pool.query(sql, args);

let clickup = []; // Calls
let answerValue = () => ({ status: 200, body: { id: "cu1", url: "https://app.clickup.com/t/cu1" } });
const fetcher = async (target, init) => {
  assert.equal(new URL(target).hostname, "api.clickup.com");
  clickup.push({ target, init, body: JSON.parse(init.body) });
  const a = await answerValue();
  if (a instanceof Error) throw a;
  return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
};
const config = { ENTERPRISE_CLICKUP_TOKEN: "pk_test", ENTERPRISE_CLICKUP_LIST_IDS: "111,222" };
const owner = { id: "owner", role: "owner" }, mia = { id: "mia", role: "employee" }, ben = { id: "ben", role: "employee" };
const access = (cfg = config, ok = true) => ({ allowed: () => ok, config: async () => cfg });
let ok = 0;
const check = async (name, fn) => { await fn(); ok++; console.log("  ok  ", name); };
const status = async (id) => (await q("SELECT status FROM enterprise_actions WHERE id=$1", [id])).rows[0].status;

try {
  await admin.query("CREATE SCHEMA " + ns);
  await q("CREATE TABLE enterprise_users (id text PRIMARY KEY)");
  await q("INSERT INTO enterprise_users VALUES ('owner'),('mia'),('ben')");
  await q(schema);
  await q(schema);
  const actions = createActions({ q, connect: () => pool.connect(), core: runtime, fetcher });

  await check("Proposal is checked: only shared list, no foreign fields", async () => {
    await assert.rejects(actions.propose(mia, "project", "clickup_task", { list_id: "999", name: "x" }, config), /Liste nicht freigegeben/);
    await assert.rejects(actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "" }, config), /Titel/);
    await assert.rejects(actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "x", assignee: 5 }, config), /Unbekanntes Feld/);
    await assert.rejects(actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "x", due_date: "morgen" }, config), /Datum/);
    await assert.rejects(actions.propose(mia, "mail", "clickup_task", { list_id: "111", name: "x" }, config), /nicht erlaubt/);
    for (const due_date of ["2026-02-29", "2026-04-31", "2026-03-01x", null, 123]) {
      await assert.rejects(actions.propose(mia, "project", "clickup_task", {list_id:"111",name:"QA",due_date},config), /Datum/);
    }
    await assert.rejects(actions.propose(mia,"project","clickup_task",{list_id:"1".repeat(23),name:"QA"},
      {...config,ENTERPRISE_CLICKUP_LIST_IDS:"1".repeat(22)}), /Liste/);
    assert.equal(clickup.length, 0, "ein Vorschlag ruft ClickUp nie auf");
  });
  let a1;
  await check("Proposal is ready as 'proposed'", async () => {
    a1 = (await actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "Rechnung prüfen", due_date: "2027-01-15" }, config)).id;
    assert.equal(await status(a1), "vorgeschlagen");
  });
  await check("only the proposing person releases; management may refuse, not execute", async () => {
    assert.equal((await actions.decide(ben, a1, true, access())).status, 403);
    assert.equal((await actions.decide(owner, a1, true, access())).status, 403);
    assert.equal(clickup.length, 0);
  });
  await check("Approval shall be carried out once and shall record the result", async () => {
    const r = await actions.decide(mia, a1, true, access());
    assert.equal(r.status, 200);
    assert.equal(r.result.status, "erfolgreich");
    assert.equal(clickup.length, 1);
    assert.equal(clickup[0].target, "https://api.clickup.com/api/v2/list/111/task");
    assert.equal(clickup[0].init.headers.Authorization, "pk_test");
    assert.equal(clickup[0].body.name, "Rechnung prüfen");
    assert.equal(clickup[0].body.due_date, Date.parse("2027-01-15T12:00:00Z"));
    assert.equal((await actions.decide(mia, a1, true, access())).status, 409, "zweite Freigabe");
    assert.equal(clickup.length, 1);
  });
  await check("Double-permit simultaneously runs once", async () => {
    clickup = [];
    const id = (await actions.propose(mia, "project", "clickup_task", { list_id: "222", name: "Doppelt" }, config)).id;
    const rs = await Promise.all([actions.decide(mia, id, true, access()), actions.decide(mia, id, true, access())]);
    assert.equal(clickup.length, 1);
    assert.ok(rs.some((r) => r.status === 409 || /NICHT AUSGEFUEHRT/.test(r.result?.detail ?? "")) || rs.every((r) => r.status === 200));
    assert.equal(await status(id), "erfolgreich");
  });
  await check("ClickUp rejects: failed without a lock", async () => {
    clickup = [];
    answerValue = () => ({ status: 400, body: { err: "x" } });
    const id = (await actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "Abgelehnt" }, config)).id;
    assert.equal((await actions.decide(mia, id, true, access())).result.status, "fehlgeschlagen");
  });
  await check("A changed proposal cannot inherit authorization from the displayed payload", async () => {
    clickup = [];
    answerValue = () => ({ status: 200, body: { id: "would-be-created" } });
    const {id} = await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"Original"},config);
    const changed = access();
    changed.config = async () => {
      await q("UPDATE enterprise_actions SET payload = payload || jsonb_build_object('name','Changed') WHERE id=$1",[id]);
      return config;
    };
    const decision = await actions.decide(mia,id,true,changed);
    assert.equal(clickup.length,0);
    assert.equal(decision.status,409);
    assert.equal((await q("SELECT decided_by FROM enterprise_actions WHERE id=$1",[id])).rows[0].decided_by,null);
    assert.equal((await actions.decide(mia,id,true,access())).status,409,"Tampering before lookup is also rejected");
  });
  await check("An overlapping refusal cannot be rewritten as a personal approval", async () => {
    clickup = [];
    const {id} = await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"Stop"},config);
    const denied = access();
    denied.config = async () => {
      await actions.decide(owner,id,false,access());
      return config;
    };
    const decision=await actions.decide(mia,id,true,denied);
    assert.equal(decision.status,409);
    assert.equal((await q("SELECT decided_by FROM enterprise_actions WHERE id=$1",[id])).rows[0].decided_by,owner.id);
    assert.equal(clickup.length,0);
  });
  await check("Revocation between reservation and dispatch prevents the external write", async () => {
    clickup = [];
    answerValue = () => ({ status: 200, body: { id: "should-not-exist" } });
    const {id} = await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"Revoked"},config);
    const grant = access();
    const seen = [];
    grant.authorize = async (client, agent) => {
      assert.equal(agent, "project");
      const row = (await client.query("SELECT status FROM enterprise_actions WHERE id=$1", [id])).rows[0];
      seen.push(row.status);
      return row.status === "vorgeschlagen";
    };
    const response = await actions.decide(mia, id, true, grant);
    assert.equal(clickup.length, 0);
    assert.equal(response.status, 403);
    assert.deepEqual(seen, ["vorgeschlagen", "reserviert"]);
    const stored = (await q("SELECT status, dispatch_phase, receipt FROM enterprise_actions WHERE id=$1", [id])).rows[0];
    assert.equal(stored.status, "fehlgeschlagen");
    assert.equal(stored.dispatch_phase, "reserved");
    assert.equal(stored.receipt, null);
  });
  await check("Proposal, execution attempt and provider identity are distinct", async () => {
    answerValue = () => ({ status: 200, body: { id: "ct1" } });
    const {id} = await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"IDs"},config);
    const before=(await q("SELECT * FROM enterprise_actions WHERE id=$1",[id])).rows[0];
    assert.ok(before.intent_id && before.provider_key && before.payload_hash);
    assert.equal(before.attempt_id,null);
    assert.equal((await actions.decide(mia,id,true,access())).result.status,"erfolgreich");
    const after=(await q("SELECT * FROM enterprise_actions WHERE id=$1",[id])).rows[0];
    assert.equal(after.intent_id,before.intent_id);
    assert.ok(after.attempt_id);
    assert.equal(new Set([after.intent_id,after.provider_key,after.attempt_id]).size,3);
    assert.equal(after.payload_hash,before.payload_hash);
  });
  await check("Reject stale previews and authority lost while loading the connection", async () => {
    clickup=[];
    const {id} = await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"Verify"},config);
    const invalid=await actions.decide(mia,id,true,{...access(),review:"stale"});
    assert.equal(invalid.status,409);
    const current=(await actions.list(mia)).find(row=>row.id===id);
    assert.match(current.review,/^[a-f0-9]{64}$/);
    const changed=await actions.decide(mia,id,true,{
      ...access(),review:current.review,authorize:async()=>false,
    });
    assert.equal(changed.status,403);
    assert.equal(clickup.length,0);
    assert.equal(await status(id),"vorgeschlagen");
  });
  await check("Expired proposals pause before dispatch and can be dismissed", async () => {
    clickup=[];
    const {id}=await actions.propose(mia,"project","clickup_task",{list_id:"111",name:"Expired"},config);
    await q("UPDATE enterprise_actions SET created_at=now()-interval '25 hours' WHERE id=$1",[id]);
    assert.equal((await actions.decide(mia,id,true,access())).status,409);
    assert.equal(clickup.length,0);
    assert.equal(await status(id),"vorgeschlagen");
    assert.equal((await actions.decide(mia,id,false,access())).status,200);
  });
  let uncertain, second;
  await check("Network error after sending: unclear, the same action remains blocked", async () => {
    clickup = [];
    answerValue = () => Object.assign(new TypeError("fetch failed"), {});
    uncertain = (await actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "Unsicher" }, config)).id;
    assert.equal((await actions.decide(mia, uncertain, true, access())).result.status, "unklar");
    answerValue = () => ({ status: 200, body: { id: "cu2" } });
    second = (await actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "Unsicher" }, config)).id;
    const r = await actions.decide(mia, second, true, access());
    assert.match(r.result.detail, /NICHT AUSGEFUEHRT/);
    assert.equal(await status(second), "vorgeschlagen", "bleibt bis zur Klärung offen");
    assert.equal(clickup.length, 1, "kein zweiter Aufruf");
  });
  await check("An unfamiliar provider exception cannot authorize a duplicate after handoff", async () => {
    clickup=[];
    answerValue = () => Error("Synthetic lost acknowledgement");
    const propose = () => actions.propose(mia,"project","clickup_task",{list_id:"111",name:"No acknowledgement"},config);
    const first = await propose();
    const result = await actions.decide(mia,first.id,true,access());
    assert.equal(result.result.status,"unklar");
    assert.doesNotMatch(result.result.detail,/Synthetic lost acknowledgement/);
    const retry=await propose();
    await actions.decide(mia,retry.id,true,access());
    assert.equal(await status(retry.id),"vorgeschlagen");
    assert.equal(clickup.length,1);
    await actions.decide(mia,retry.id,false,access());
    await actions.resolve(owner,first.id);
  });
  await check("5xx from ClickUp is considered unclear", async () => {
    answerValue = () => ({ status: 502 });
    const id = (await actions.propose(ben, "project", "clickup_task", { list_id: "222", name: "Gateway" }, config)).id;
    assert.equal((await actions.decide(ben, id, true, access())).result.status, "unklar");
  });
  await check("only clarifies the management; after that the blocked proposal runs", async () => {
    answerValue = () => ({ status: 200, body: { id: "cu3" } });
    assert.equal((await actions.resolve(mia, uncertain)).status, 403);
    assert.equal((await actions.resolve(owner, uncertain)).status, 200);
    assert.equal(await status(uncertain), "geklaert");
    clickup = [];
    assert.equal((await actions.decide(mia, second, true, access())).result.status, "erfolgreich");
    assert.equal(clickup.length, 1);
  });
  await check("Rights or List withdrawn since proposal: no execution", async () => {
    clickup = [];
    const id = (await actions.propose(mia, "project", "clickup_task", { list_id: "222", name: "Später" }, config)).id;
    assert.equal((await actions.decide(mia, id, true, access(config, false))).status, 403);
    assert.equal((await actions.decide(mia, id, true, access({ ...config, ENTERPRISE_CLICKUP_LIST_IDS: "111" }))).status, 409);
    assert.equal(clickup.length, 0);
    assert.equal((await actions.decide(owner, id, false, access())).result.status, "abgelehnt");
  });
  await check("List: Employees see only their own, management all", async () => {
    assert.ok((await actions.list(mia)).every((a) => a.user_id === "mia"));
    const all = await actions.list(owner);
    assert.ok(all.some((a) => a.user_id === "ben") && all.some((a) => a.user_id === "mia"));
    assert.match(all.find((a) => a.id === a1).summary, /Rechnung prüfen.*fällig 2027-01-15/);
  });
  await check("Cancelled reservation of an earlier process becomes unclear", async () => {
    const id = (await actions.propose(mia, "project", "clickup_task", { list_id: "111", name: "Abgebrochen" }, config)).id;
    await q("UPDATE enterprise_actions SET status='reserviert', process='alt' WHERE id=$1", [id]);
    assert.equal(await actions.orphaned(), 0, "Allow legacy instances to drain during an upgrade");
    await q("UPDATE enterprise_actions SET updated_at=now()-interval '2 hours' WHERE id=$1",[id]);
    assert.equal(await actions.orphaned(), 1);
    assert.equal(await status(id), "unklar");
  });
  await check("Duration: the model can only propose, at most once per order", async () => {
    const proposed = [];
    const result = await runtime.enterpriseTurn({
      agent: "project",
      instructions: "Test",
      query: "Lege eine Aufgabe an",
      user: "t",
      model: "openai:gpt-6-luna",
      allowedModels: ["openai:gpt-6-luna"],
      tool: "search_projects",
      context: "{}",
      history: [],
      execute: async () => "{}",
      propose: { ...KINDS.clickup_task.tool, run: async (args) => { proposed.push(args); return "Vorschlag #1 angelegt. NICHT ausgeführt."; } },
    });
    assert.equal(result.answer, "Vorschlag liegt zur Freigabe bereit.");
    assert.deepEqual(proposed, [{ list_id: "111", name: "Angebot prüfen" }]);
    const outputs = calls.at(-1).input.filter((i) => i.type === "function_call_output").map((i) => i.output);
    assert.ok(outputs.some((o) => /Nur ein Vorschlag pro Auftrag/.test(o)));
    assert.ok(calls[0].tools.some((t) => t.name === "propose_clickup_task"));
  });
  await check("Only a persisted provider receipt can certify a write. Proposal wording is bounded.",async()=>{
    const stored=await q("SELECT receipt,attempt_id,payload_hash,intent_id FROM enterprise_actions WHERE id=$1",[a1]);
    const {receipt,attempt_id,payload_hash,intent_id}=stored.rows[0];
    assert.equal(receipt.reference,"cu1");
    assert.equal(receipt.destination,"111");
    assert.equal(receipt.step,attempt_id);
    assert.equal(receipt.task,intent_id);
    assert.equal(receipt.actor,mia.id);
    assert.equal(receipt.inputVersion,payload_hash);
    for (completion of ["I created the ClickUp task.","Ich habe die Aufgabe angelegt.","The task was created."]) {
      const inputs={
        agent:"project",instructions:"Test",query:"Prepare a task",user:"t",model:"openai:gpt-6-luna",
        allowedModels:["openai:gpt-6-luna"],tool:"search_projects",context:"{}",history:[],
        execute:async()=>"{}",propose:{...KINDS.clickup_task.tool,run:async()=>({id:42,summary:"Review"})}
      };
      const result=await runtime.enterpriseTurn(inputs);
      assert.ok(result.answer.includes("#42"),result.answer);
      assert.ok(!result.answer.includes(completion));
      inputs.propose.run=async()=>{throw Error("unavailable");};
      const rejected=await runtime.enterpriseTurn(inputs);
      assert.ok(!rejected.answer.includes(completion) && !rejected.answer.includes("#42"));
    }
    completion="Vorschlag liegt zur Freigabe bereit.";
  });
  await check("Duration without a proposal tool, it does not offer the model", async () => {
    calls.length = 0;
    await runtime.enterpriseTurn({
      agent: "project", instructions: "Test", query: "Was steht an?", user: "t", model: "openai:gpt-6-luna",
      allowedModels: ["openai:gpt-6-luna"], tool: "search_projects", context: "{}", history: [], execute: async () => "{}",
    }).catch(() => {});
    assert.ok(!calls[0].tools?.some((t) => t.name === "propose_clickup_task"));
  });
  console.log(`OK — Enterprise-Schreibaktionen: ${ok} Prüfungen (Freigabe, Aktionsbuch, Laufzeit).`);
} finally {
  await pool.end().catch(() => {});
  await admin.query("DROP SCHEMA IF EXISTS " + ns + " CASCADE").catch(() => {});
  await admin.end();
  provider.close();
}
