// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { summarize } from "@workspace/lukas-core/home-metrics";
import { homeMetrics } from "../src/routes/home-metrics.ts";
import { lukasAuth } from "../src/middlewares/auth.ts";

const revenue = "\uFEFFDatum;Betrag;Währung\r\n02.03.2026;-0,03;eur\r\n01.03.2026;100,10;EUR";
const campaigns = 'date,campaign,spend,clicks,conversions,currency\n2026-03-01,"Search, West",4.99,13,2,USD\n2026-03-02,"Search, West",0.01,2,0,USD';

test("exact cents, German dates, reversals, sorted days and quoted campaign names", () => {
  const report = summarize("revenue", revenue);
  assert.equal(report.cents, 10007);
  assert.deepEqual(report.daily.map(day => day.cents), [10010,-3]);
  assert.deepEqual(summarize("campaigns", campaigns).campaigns, [
    { name:"Search, West", cents:500, clicks:15, conversions:2 }
  ]);
});
test("reject ambiguous, duplicate, malformed and mixed-currency snapshots", () => {
  for (const raw of [revenue.replace("100,10","1,000"), revenue.replace("eur","USD"),
    revenue.replace("01.03","02.03"), revenue.replace("01.03","31.02"),
    revenue.replace("Betrag","Adresse"), revenue + ";private", "", "a".repeat(524289)])
    assert.throws(() => summarize("revenue",raw));
  for (const raw of [campaigns.replace("4.99","-5"),campaigns.replace("13","1.5"),
    campaigns.replace("13","-1"), campaigns.replace("03-02","03-01"), revenue])
    assert.throws(() => summarize("campaigns",raw));
});

test("private preview, edits, concurrent updates, revocation and isolated push keys", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = await readFile(new URL("../../../lib/db/migrations/0039_home_metrics.sql", import.meta.url), "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const old = process.env.LUKAS_API_TOKEN;
  process.env.LUKAS_API_TOKEN = "private-owner-test";
  t.after(() => { if (old === undefined) delete process.env.LUKAS_API_TOKEN; else process.env.LUKAS_API_TOKEN = old; });
  const app = express(), routes = homeMetrics(db);
  app.use("/api", routes.incoming);
  app.use("/api", lukasAuth, routes.owner);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  const send = (path, token, body, extra={}) => fetch(base+path, {
    method:body === undefined ? "GET" : "POST", body,
    headers:{"Content-Type":"text/csv", Authorization:"Bearer "+token, ...extra}
  });
  const owner = process.env.LUKAS_API_TOKEN, path = "/lukas/home-metrics";
  const edit = (action, rev, data="") => send(path+"/revenue/"+action,owner,data,{"If-Match":String(rev)});
  const get = async () => (await send(path,owner)).json();
  assert.equal((await send(path,"wrong")).status,401);
  assert.equal((await send(path+"/revenue/import","wrong",revenue)).status,401);
  assert.equal((await edit("preview",0,revenue)).status,200);
  assert.deepEqual(await get(),{});
  assert.equal((await edit("import",0,revenue)).status,200);
  assert.equal((await edit("import",0,revenue)).status,409);
  assert.equal((await edit("import",1,"bad data")).status,422);
  assert.equal((await get()).revenue.snapshot.cents,10007);
  const {token} = await (await edit("connect",1)).json();
  assert.match(token,/^lkfeed_[0-9a-f]{64}$/);
  assert.equal((await send(path,token)).status,401);
  assert.equal((await edit("import",2,revenue)).status,409);
  assert.equal((await edit("clear",2)).status,409);
  const time = Date.now();
  const push = (feed, key, at, body) => send("/home-feed/"+feed,key,body,{"X-Snapshot-Time":String(at)});
  assert.equal((await push("campaigns",token,time,campaigns)).status,401);
  assert.equal((await push("revenue",owner,time,revenue)).status,401);
  assert.equal((await push("revenue",token,time-360000,revenue)).status,400);
  assert.equal((await push("revenue",token,new Date(time).toISOString(),revenue.replace("100,10","4,02"))).status,204);
  assert.equal((await push("revenue",token,time,revenue)).status,409);
  assert.equal((await push("revenue",token,time-1,revenue)).status,409);
  const saved = await get();
  assert.equal(saved.revenue.snapshot.cents,399);
  assert.equal(saved.revenue.connected,true);
  assert.doesNotMatch(JSON.stringify(saved),/lkfeed_|token_digest|Betrag/);
  assert.equal((await edit("disconnect",3)).status,200);
  assert.equal((await push("revenue",token,time+1,revenue)).status,401);
  assert.equal((await get()).revenue.snapshot.cents,399);
  assert.equal((await edit("clear",4)).status,200);
  assert.equal((await get()).revenue.snapshot,null);
});

test("feed requests are limited before storage, independently from owner reads", async t => {
  let queries = 0;
  const routes = homeMetrics({ query: async () => { queries++; return { rows: [] }; } });
  const old = process.env.LUKAS_API_TOKEN;
  process.env.LUKAS_API_TOKEN = "private-owner-test";
  t.after(() => { if (old === undefined) delete process.env.LUKAS_API_TOKEN; else process.env.LUKAS_API_TOKEN = old; });
  const app = express();
  app.use("/api", routes.incoming, lukasAuth, routes.owner);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  for (let i=0; i<=30; i++) {
    const response = await fetch(base+"/home-feed/revenue", {
      method:"POST", headers:{Authorization:"Bearer lkfeed_"+"a".repeat(64), "X-Real-IP":"192.0.2."+i}
    });
    assert.equal(response.status, i===30 ? 429 : 401);
    await response.text();
  }
  assert.equal(queries,30);
  const res = await fetch(base+"/lukas/home-metrics",{headers:{Authorization:"Bearer private-owner-test"}});
  assert.equal(res.status,200);
  assert.equal(queries,31);
});
