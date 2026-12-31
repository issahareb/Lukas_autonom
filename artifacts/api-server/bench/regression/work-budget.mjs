// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly work budget on a migrated database without any manual SQL:
// fresh start, holds, settlement, races, month change and waiting orders.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    console.log(runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"], { timeout: 100_000 })
      .trim().split("\n").filter(line => line.startsWith("PASS")).join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  const calls = [];
  // Keep the accepted calls outstanding until every contender has either
  // reached the receiver or failed admission. A sleep lets fast settlements
  // release credit while other clients are still establishing connections.
  let open = 0, peak = 0, rejected = 0, release, allDecided;
  const gate = new Promise(resolve => { release = resolve; });
  const decisions = new Promise(resolve => { allDecided = resolve; });
  const checkGate = () => { if (open + rejected === 12) allDecided(); };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    calls.push(request.model);
    if (request.model === "nostream" && request.stream) { res.writeHead(400); return res.end("Streaming not supported"); }
    if (request.model === "refused") { res.writeHead(503); return res.end("fake outage"); }
    if (request.model === "lost") return req.socket.destroy();
    if (request.model === "slow") {
      peak = Math.max(peak, ++open);
      checkGate();
      await gate;
      open--;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      id: "test_" + calls.length, model: request.model,
      choices: [{ message: { content: "good" }, finish_reason: "stop" }],
      ...(request.model === "silent" ? {} : { usage: { prompt_tokens: 200, completion_tokens: 10,
        ...(request.model === "thinking" ? { total_tokens: 250 } : {}),
        ...(request.model === "reported" ? { cost: 0.0123 } : {}) } }),
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/v1";
  Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "production", LUKAS_LOCAL_BASE_URL: base });
  const { pool } = await import("@workspace/db");
  const { callLukasModel } = await import("@workspace/lukas-core/model/model-client");
  const { withUsageJob: job } = await import("@workspace/lukas-core/usage/job");
  const { backgroundSpending, inSpendScope, WorkBudgetDenied } = await import("@workspace/lukas-core/usage/spend-policy");
  const { saveWorkBudget: save, workBudget, reserveWork } = await import("@workspace/lukas-core/usage/work-budget");
  const { drainUsageWrites: flush } = await import("@workspace/lukas-core/usage/source");
  const schedule = await import("../../src/lib/schedule.ts");
  const { changeWorkBudget, reportPausedWork, scheduleHint, workBudgetOverview } = await import("../../src/lib/work-budget.ts");

  const call = (source, model = "fixture", options = {}) => callLukasModel({
    route: { model, provider: "local", profile: "general", reason: "offline" },
    quelle: source, maxTokens: 1000, allowFallback: false, signal: AbortSignal.timeout(6000),
    messages: [{ role: "user", content: "Synthetic input" }], ...options,
  });
  const blocked = async (work, label) => {
    const count = calls.length;
    await assert.rejects(work, WorkBudgetDenied, label);
    assert.equal(calls.length, count, label + " reached a provider");
  };
  const rows = async (sql, values) => (await pool.query(sql, values)).rows;
  const last = async () => (await rows("SELECT model, held_microusd::int held, charged_microusd::int charged, basis FROM lukas_work_charges ORDER BY created_at DESC LIMIT 1"))[0];
  const notices = () => rows("SELECT id, betreff, text, status FROM lukas_meldungen ORDER BY id");
  // USD 10 per million input and 100 per million output tokens.
  const price = { inputUsd: 10, outputUsd: 100 };
  const rates = Object.fromEntries(["fixture", "slow", "refused", "lost", "nostream", "silent", "thinking", "reported"].map(name => ["local:" + name, price]));
  try {
    // A fresh installation has the tables and no permission to spend.
    assert.equal(await backgroundSpending(), "missing");
    assert.equal((await call("chat")).content, "good", "Chat works without a budget");
    for (const source of ["autonomie", "reflexion", "moltbook"]) await blocked(() => call(source), source);
    await blocked(() => job("autonomie", undefined, () => job("unteragent", undefined, () => call("chat"))), "A child with a chat label");
    assert.equal((await rows("SELECT count(*)::int n FROM lukas_work_charges"))[0].n, 0);
    console.log("PASS fresh installation: chat works, autonomous work waits for the operator");

    // A due order waits, is reported once and runs exactly once after approval.
    let runs = 0;
    const execute = async () => { runs++; return job("autonomie", undefined, async () => (await call("chat")).content); };
    const order = await schedule.createRecurringJob({ titel: "Morning inbox", auftrag: "Look at the inbox", plan: { art: "taeglich", zeit: "08:30" } });
    assert.equal(await schedule.runScheduleTick(execute), 0);
    assert.equal((await notices()).length, 0, "An order that is not due needs no message");
    await pool.query("UPDATE lukas_dauerauftraege SET naechster_lauf=now()-interval '1 day' WHERE id=$1", [order.id]);
    await Promise.all(Array.from({ length: 6 }, () => reportPausedWork("missing", "schedule")));
    for (let i = 0; i < 3; i++) assert.equal(await schedule.runScheduleTick(execute), 0);
    assert.equal(runs, 0);
    let list = await notices();
    assert.equal(list.length, 1, "One message for one pause");
    assert.match(list[0].text, /Morning inbox/);
    assert.equal(list[0].status, "offen");
    assert.match(await scheduleHint(), /noch kein Monatsbudget/);
    assert.equal((await workBudgetOverview()).waitingJobs, 1);
    const view = await changeWorkBudget({ monthlyUsd: 1, rates });
    assert.equal(view.status, "available");
    assert.equal(view.monthlyUsd, 1);
    assert.equal((await notices())[0].status, "erledigt", "Saving an amount closes the message");
    assert.equal(await scheduleHint(), "");
    assert.equal(await schedule.runScheduleTick(execute), 1);
    assert.equal(await schedule.runScheduleTick(execute), 0);
    assert.equal(runs, 1, "A missed order runs once");
    assert.deepEqual((await rows("SELECT letzter_status FROM lukas_dauerauftraege"))[0], { letzter_status: "good" });
    console.log("PASS waiting order: one message, one run after approval, no second run");

    // Settlement uses the reported tokens, the provider's amount, or the hold.
    assert.equal(200 * 10 + 10 * 100, 3000);
    let entry = await last();
    assert.deepEqual([entry.charged, entry.basis], [3000, "operator"]);
    assert.ok(entry.held > entry.charged, "The hold is an upper bound");
    await call("autonomie", "thinking");
    assert.equal((await last()).charged, 200 * 10 + 50 * 100, "Hidden reasoning tokens count as output");
    await call("autonomie", "reported");
    assert.deepEqual([(await last()).charged, (await last()).basis], [12_300, "reported"]);
    await assert.rejects(call("autonomie", "refused"));
    assert.deepEqual([(await last()).charged, (await last()).basis], [0, "refused"]);
    await assert.rejects(call("autonomie", "lost"));
    assert.equal((await last()).charged, null, "An interrupted request keeps its hold");
    await call("autonomie", "silent");
    assert.equal((await last()).charged, null, "An answer without usage keeps its hold");
    const before = (await rows("SELECT count(*)::int n FROM lukas_work_charges"))[0].n;
    assert.equal((await call("autonomie", "nostream", { onDelta: () => {} })).content, "good");
    const added = await rows("SELECT charged_microusd::int charged FROM lukas_work_charges ORDER BY created_at OFFSET $1", [before]);
    assert.deepEqual(added.map(row => row.charged), [0, 3000], "Each request has its own hold");
    const twice = await inSpendScope("autonomie", () => reserveWork({ provider: "local", model: "fixture" }, 100, 100));
    await twice.settle({ usage: { eingabe: 1, ausgabe: 1, cacheLesen: null, cacheSchreiben: null }, failed: false, unreached: false });
    await twice.settle({ failed: true, unreached: true });
    assert.equal((await last()).charged, 110, "The first known outcome wins");
    const plain = await reserveWork({ provider: "local", model: "fixture" }, 100, 100);
    await plain.settle({ failed: true, unreached: true });
    const search = await reserveWork({ provider: "local", model: "fixture" }, 100, 100, 0.03);
    assert.equal(search.heldMicros, plain.heldMicros + 30_000, "The fee of a provider tool is held with the tokens");
    await search.settle({ usage: { eingabe: 1, ausgabe: 1, cacheLesen: null, cacheSchreiben: null }, reportedUsd: 0.0101, failed: false, unreached: false });
    assert.equal((await last()).charged, 10_100, "and booked as one amount");
    const sums = await workBudget();
    const [{ total }] = await rows("SELECT sum(coalesce(charged_microusd, held_microusd))::int total FROM lukas_work_charges");
    assert.equal(sums.monthMicros, total);
    assert.equal(sums.remainingMicros, 1_000_000 - total);
    console.log("PASS settlement: reported tokens, provider amount, refusals, lost answers and repetitions");

    // Parallel requests can never exceed the amount.
    await pool.query("TRUNCATE lukas_work_charges");
    const one = await reserveWork({ provider: "local", model: "slow" }, 40, 1000);
    await pool.query("TRUNCATE lukas_work_charges");
    await save({ monthlyUsd: 0.35, rates });
    const attempts = calls.length;
    const pending = Array.from({ length: 12 }, () => call("autonomie", "slow").catch(error => {
      rejected++;
      checkGate();
      throw error;
    }));
    const settled = Promise.allSettled(pending);
    let timer;
    try {
      await Promise.race([decisions, new Promise((_,reject) => {
        timer=setTimeout(()=>reject(Error("Not all budget attempts reached a decision")),5000);
      })]);
      const holds = await rows("SELECT count(*)::int AS n, sum(held_microusd)::int AS held FROM lukas_work_charges");
      assert.equal(holds[0].n,3);
      assert(holds[0].held > 300000 && holds[0].held <= 350000);
    } finally { clearTimeout(timer); release(); }
    const results = await settled;
    const accepted = results.filter(r => r.status === "fulfilled").length;
    assert.ok(one.heldMicros > 100_000 && one.heldMicros < 117_000);
    assert.equal(accepted, 3, "Three holds fit into the amount");
    assert.equal(peak, 3);
    assert.equal(calls.length - attempts, 3);
    assert.ok(results.filter(r => r.status === "rejected").every(r => r.reason instanceof WorkBudgetDenied));
    console.log("PASS race: twelve parallel requests, three fit, none exceeds the amount");

    // Used up, then a new month. A daily limit ends earlier and on its own.
    await pool.query("TRUNCATE lukas_work_charges");
    await save({ monthlyUsd: 1, rates });
    await pool.query("INSERT INTO lukas_work_charges(id,provider,model,held_microusd,charged_microusd) VALUES (gen_random_uuid(),'local','fixture',999999,999999)");
    assert.equal(await backgroundSpending(), "exhausted");
    await blocked(() => call("autonomie"), "Used-up month");
    await pool.query("UPDATE lukas_dauerauftraege SET naechster_lauf=now()-interval '1 minute'");
    for (let i = 0; i < 3; i++) assert.equal(await schedule.runScheduleTick(execute), 0);
    list = (await notices()).filter(n => /aufgebraucht/.test(n.betreff));
    assert.equal(list.length, 1);
    assert.match(list[0].text, /Das Monatsbudget von 1,00\s\$ reicht/);
    await pool.query("UPDATE lukas_work_charges SET created_at=date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 second'");
    await pool.query("UPDATE lukas_work_budget SET notice_key='month:2020-01'");
    assert.equal(await backgroundSpending(), "available", "A new month starts from zero");
    assert.equal(await schedule.runScheduleTick(execute), 1, "Work continues without a new approval");
    assert.equal((await notices()).find(n => n.id === list[0].id).status, "erledigt");
    await save({ monthlyUsd: 10, dailyUsd: 0.5, rates });
    await pool.query("INSERT INTO lukas_work_charges(id,provider,model,held_microusd,charged_microusd) VALUES (gen_random_uuid(),'local','fixture',499999,499999)");
    assert.equal(await backgroundSpending(), "exhausted");
    assert.equal((await workBudget()).limitedBy, "day");
    await reportPausedWork("exhausted", "goals");
    assert.match((await notices()).at(-1).text, /Tageslimit von 0,50\s\$ ist erreicht[\s\S]*Arbeit an deinen Zielen wartet/);
    await blocked(() => call("autonomie"), "Used-up day");
    await pool.query("UPDATE lukas_work_charges SET created_at=created_at-interval '1 day'");
    assert.equal(await backgroundSpending(), "available");
    console.log("PASS used-up month and day: one message each, automatic continuation");

    // The budget ends during a run. The report says so in plain words.
    await pool.query("TRUNCATE lukas_work_charges");
    await save({ monthlyUsd: 0.13, rates });
    await pool.query("UPDATE lukas_dauerauftraege SET naechster_lauf=now()-interval '1 minute'");
    assert.equal(await schedule.runScheduleTick(() => job("autonomie", undefined, async () => {
      for (let i = 0; i < 40; i++) await call("chat");
      return "unreachable";
    })), 1);
    assert.match((await notices()).at(-1).text, /^Unterbrochen: Das Budget/);
    assert.ok((await workBudget()).monthMicros <= 130_000);

    // An unknown price counts as expensive. A model on the own computer is free if the operator says so.
    await save({ monthlyUsd: 5, rates: {} });
    await call("autonomie");
    assert.deepEqual([(await last()).charged, (await last()).basis], [200 * 10 + 10 * 50, "fallback"]);
    await save({ monthlyUsd: 5, rates: { "local:fixture": { inputUsd: 0, outputUsd: 0 } } });
    await call("autonomie");
    assert.deepEqual([(await last()).held, (await last()).charged], [0, 0]);
    await save({ monthlyUsd: 6 });
    assert.deepEqual(Object.keys((await workBudget()).rates), ["local:fixture"], "Changing the amount keeps the prices");
    for (const input of [{ monthlyUsd: -1 }, { monthlyUsd: NaN }, { monthlyUsd: 1e9 }, { monthlyUsd: 1, rates: { "bad key": price } }, { monthlyUsd: 1, rates: { "local:x": { inputUsd: -1, outputUsd: 0 } } }])
      await assert.rejects(save(input), RangeError);
    assert.equal((await workBudget()).monthlyMicros, 6_000_000);
    await save({ monthlyUsd: null });
    assert.equal(await backgroundSpending(), "missing", "Removing the amount stops autonomous work");
    await blocked(() => call("autonomie", "fixture"), "Withdrawn budget");
    console.log("PASS end during a run, unknown and free prices, invalid amounts and withdrawal");

    // A model on the own machine costs no money. Its allowance counts tokens and never pays for anything else.
    await pool.query("TRUNCATE lukas_work_charges");
    await save({ monthlyUsd: null, monthlyTokens: 30_000 });
    assert.equal(await backgroundSpending(), "available");
    await call("autonomie", "thinking");
    let own = (await rows("SELECT held_microusd::int usd, held_tokens::int held, charged_tokens::int charged, basis FROM lukas_work_charges"))[0];
    assert.deepEqual([own.usd, own.charged, own.basis], [0, 250, "own"]);
    assert.ok(own.held > 250);
    assert.equal((await workBudget()).remainingTokens, 29_750);
    assert.equal(await reserveWork({ provider: "openai", model: "gpt-6-luna" }, 100, 100), undefined, "Tokens never pay a provider");
    assert.equal(await reserveWork({ provider: "local", model: "x", base: "https://relay.example.com/v1" }, 100, 100), undefined, "A public address may cost money");
    assert.equal(await reserveWork({ provider: "local", model: "x", base }, 29_000, 1_000), undefined, "More than what is left");
    process.env.ANTHROPIC_API_KEY = "fixture";
    assert.equal(await backgroundSpending(), "missing", "With a paid provider connected, only money counts");
    assert.equal((await workBudgetOverview()).counts, "money");
    delete process.env.ANTHROPIC_API_KEY;
    assert.deepEqual([(await workBudgetOverview()).counts, (await workBudgetOverview()).spentTokens], ["tokens", 250]);
    await save({ monthlyUsd: null });
    assert.equal((await workBudget()).monthlyTokens, 30_000, "An older client keeps the tokens");
    for (const monthlyTokens of [-1, 0.5, 1e15]) await assert.rejects(save({ monthlyUsd: null, monthlyTokens }), RangeError);
    await save({ monthlyUsd: null, monthlyTokens: null });
    assert.equal(await backgroundSpending(), "missing");
    console.log("PASS own machine: tokens instead of money, never for a paid provider");

    // Background embeddings pay from the same amount, media still needs an account.
    const request = globalThis.fetch;
    let embedded = 0;
    globalThis.fetch = async (target, init) => {
      if (target !== "https://api.voyageai.com/v1/embeddings") return request(target, init);
      embedded++;
      return Response.json({ data: JSON.parse(init.body).input.map((_text, index) => ({ index, embedding: [0.1, 0.2] })), usage: { total_tokens: 1_000 } });
    };
    process.env.VOYAGE_API_KEY = "fixture";
    const { embedNewRows } = await import("../../src/lib/memory-retrieval.ts");
    const { reserveDirectAttempt } = await import("@workspace/lukas-core/usage/direct-spend");
    await pool.query("INSERT INTO lukas_memories(content,category,embedding) VALUES('Synthetic note','test',NULL)");
    assert.equal(await embedNewRows(), 0);
    assert.equal(embedded, 0, "No embedding without a budget");
    await save({ monthlyUsd: 5 });
    assert.equal(await embedNewRows(), 1);
    assert.equal(embedded, 1);
    assert.deepEqual([(await last()).model, (await last()).charged], ["voyage-3.5-lite", 60]);
    await assert.rejects(inSpendScope("autonomie", () => reserveDirectAttempt("higgsfield", "video", 1, "studio")));
    globalThis.fetch = request;
    delete process.env.VOYAGE_API_KEY;
    console.log("PASS embeddings use the budget, media generation needs a separate account");

    // A provisioned account stays independent and is never topped up from here.
    await save({ monthlyUsd: 5 });
    process.env.LUKAS_SPEND_ACCOUNT = "fixture";
    assert.equal(await backgroundSpending(), "unavailable");
    const count = calls.length;
    await assert.rejects(call("autonomie"));
    assert.equal(calls.length, count);
    assert.equal((await workBudgetOverview()).separateAccount, true);
    delete process.env.LUKAS_SPEND_ACCOUNT;
    process.env.LUKAS_REQUIRE_MODEL_BUDGET = "true";
    await assert.rejects(call("chat"), "A chat with a required account does not use the work budget");
    delete process.env.LUKAS_REQUIRE_MODEL_BUDGET;

    // The route accepts amounts only in the documented form.
    const { default: express } = await import("express");
    const { default: router } = await import("../../src/routes/work-budget.ts");
    const app = express().use(express.json()).use(router);
    const web = app.listen(0, "127.0.0.1");
    await once(web, "listening");
    const address = "http://127.0.0.1:" + web.address().port + "/lukas/work-budget";
    const put = body => fetch(address, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      for (const body of [{}, [], { monthlyUsd: "20" }, { monthlyUsd: 20, admin: true }, { monthlyUsd: -1 }, { monthlyUsd: 20, rates: { "local:x": { inputUsd: 1 } } }])
        assert.equal((await put(body)).status, 400, JSON.stringify(body));
      const saved = await put({ monthlyUsd: 20, dailyUsd: 2 });
      assert.equal(saved.status, 200);
      const state = await (await fetch(address)).json();
      assert.deepEqual([state.monthlyUsd, state.dailyUsd, state.status, state.suggestedUsd], [20, 2, "available", 20]);
      assert.ok(state.models.length > 0);
    } finally { web.close(); }
    console.log("PASS separate account and strict settings route");
    await flush();
  } finally {
    server.close();
    await pool.end();
  }
}
