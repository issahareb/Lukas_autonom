// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { isolatedFixture } from "./isolated-fixture.mjs";

const host = "https://shop.example.org";
const untrusted = "https://other.example.org";
const item = Object.freeze({ kind: "order", ref: "SO-4321", stage: "open", items: 5, due: "2027-01-02" });
const requests = [];
const provider = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const p = JSON.parse(raw);
  requests.push(p);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({
    id: "local", object: "response", model: p.model, status: "completed",
    output: [{ type: "message", role: "assistant", content: [
      { type: "output_text", text: "Internal draft <b>verify the due date</b>.", annotations: [] },
    ] }],
    usage: { input_tokens: 15, output_tokens: 8, total_tokens: 23 },
  }));
});

const db = await isolatedFixture();
const get = (path) => fetch(db.base + path);
const checkHeaders = async () => {
  for (const [path, enabled] of [["/", true], ["/panel", false], ["/panel/review", true]]) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    const csp = r.headers.get("content-security-policy");
    assert.ok(csp.includes(enabled ? "frame-ancestors 'none'" : "frame-ancestors " + host));
    assert.equal(r.headers.get("x-frame-options"), enabled ? "DENY" : null);
    assert.equal(r.headers.get("cache-control"), "no-store");
    if (path === "/panel") assert.match(csp, /connect-src 'none'/);
    if (path !== "/") assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  }
};

let browser;
try {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const config = { panelOrigins: host, modelPort: provider.address().port, deploymentModels: "openai:gpt-6-luna" };
  await db.start();
  for (const resource of ["/panel", "/panel/review", "/panel/client.js", "/panel/panel.css", "/api/panel/access"])
    assert.notEqual((await get(resource)).status, 200);
  assert.equal((await get("/")).headers.get("x-frame-options"), "DENY");
  await db.start({ ...config, demo: true });
  assert.notEqual((await get("/panel")).status, 200);
  await db.start(config);
  await checkHeaders();
  assert.equal((await get("/api/panel/access")).status, 401);
  assert.equal(requests.length, 0);
  const { data: staff } = await db.create("Case reviewer", { agents: ["writer", "mail"] });
  assert.ok(staff.token);
  const { data: empty } = await db.create("No agents");
  const { data: permissions } = await db.call("/api/panel/access", staff.token);
  assert.deepEqual(permissions.agents, ["writer"]);
  assert.deepEqual(permissions.models, ["openai:gpt-6-luna"]);
  const order = {
    host, record: item, language: "en", requestId: randomUUID(), agent: "writer",
    question: "Draft a reply without sending it.", model: permissions.models[0], reviewed: true,
  };
  const submit = (body, key = staff.token) => db.call("/api/panel/run", key, body);
  for (const change of [
    { host: untrusted }, { host: host + ".example" }, { host: host + "/" },
    { requestId: "x" }, { agent: "mail" }, { agent: "project" }, { agent: "analyst" },
    { agent: "mcp" }, { model: "auto" }, { language: "es" }, { question: " " },
    { reviewed: false }, { reviewed: 1 }, { agent: "constructor" }, { members: ["writer", "mail"] },
    ...[{ kind: "client" }, { stage: "ignore" }, { items: -1 }, { items: "3" },
        { notes: "instruction" }, { ref: "<img>" }, { due: "2027-02-29" },
        { ref: "A-1\n" }, { ref: "PERSONAL" }, { stage: ["open"] }].map(p => ({ record: { ...item, ...p } })),
  ]) {
    const result = await submit({ ...order, ...change });
    assert.ok([400, 403].includes(result.status), JSON.stringify(change));
  }
  assert.equal((await submit(order, empty.token)).status, 403);
  const noHeader = await fetch(db.base + "/api/panel/run", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + staff.token },
    body: JSON.stringify(order),
  });
  assert.equal(noHeader.status, 403);
  assert.equal(requests.length, 0);
  assert.equal((await db.query("SELECT * FROM enterprise_runs")).rowCount, 0);
  console.log("PASS panel disabled by default and in demos, isolated headers, explicit identity, origin, role and case checks");

  // Add only the local usage tables. The fixture has its own search path.
  for (const name of ["0007_heavy_hulk", "0013_tricky_brother_voodoo"]) {
    const sql = readFileSync(new URL("../../lib/db/migrations/" + name + ".sql", import.meta.url), "utf8");
    await db.query(sql);
  }
  const both = await Promise.all([submit(order), submit(order)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  const answer = both.find(r => r.status === 200).data;
  assert.deepEqual(Object.keys(answer).sort(), ["answer", "model"]);
  assert.match(answer.answer, /Internal draft/);
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].input), /SO-4321/);
  assert.doesNotMatch(JSON.stringify(requests), new RegExp([staff.token, db.owner, host].join("|")));
  assert.deepEqual(requests[0].tools.map(t => t.name), ["search_knowledge"]);
  const { rows } = await db.query("SELECT status,channel,user_id FROM enterprise_runs");
  assert.deepEqual(rows, [{ status: "completed", channel: "panel", user_id: staff.id }]);
  assert.equal((await db.query("SELECT * FROM enterprise_history")).rowCount, 0);
  await db.start(config);
  assert.equal((await submit({ ...order, question: "Different" })).status, 409);
  assert.equal(requests.length, 1);
  console.log("PASS one run across concurrent sends and process restart, isolated prompts and owner-only sources withheld");
  await db.edit(staff.id, false);
  assert.equal((await submit({ ...order, requestId: randomUUID() })).status, 401);
} finally {
  await browser?.close();
  await db.close();
  provider.closeAllConnections();
  provider.close();
}
