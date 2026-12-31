// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* Notifications to the iPhone app against a real PostgreSQL and the real routes. The service that passes them on is played here. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = await mkdtemp(join(process.cwd(), ".check-push-"));
let fixture, server, m;
try {
  fixture = await createTestDatabase();
  process.env.DATABASE_URL = fixture.url;
  delete process.env.LUKAS_PUSH_RELAY;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  const out = join(dir, "e.mjs");
  await build({
    stdin: { contents: ["export { default as routes } from './artifacts/api-server/src/routes/push';", "export * from './artifacts/api-server/src/lib/push';", "export { APPROVAL_REVISION } from './artifacts/api-server/src/lib/approval-revision';",
      "export { default as decisions } from './artifacts/api-server/src/routes/approvals';",
      "export { pool } from '@workspace/db';", "export { default as express } from 'express';"].join("\n"), resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "local", setup(x) {
      x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      x.onResolve({ filter: /^@workspace\/lukas-core\// }, a => ({ path: join(process.cwd(), "lib/lukas-core/src", a.path.slice("@workspace/lukas-core/".length) + ".ts") }));
    } }],
  });
  m = await import(pathToFileURL(out).href);
  m.pool.on("error", () => {});
  const app = m.express();
  app.use(m.express.json());
  app.use("/api", m.routes, m.decisions);
  server = await new Promise(ok => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const call = async (method, path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/lukas/push${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const sql = async (text, values) => (await m.pool.query(text, values)).rows;
  const phone = letter => letter.repeat(43);
  let status = 204;
  const look = async (times = 1) => {
    const sent = [];
    const send = async (address, init) => { sent.push([address, JSON.parse(init.body)]); if (status === "down") throw Error("away"); return new Response(null, { status }); };
    await Promise.all(Array.from({ length: times }, () => m.lookForPhones(send)));
    assert.ok(sent.every(([address]) => address === "https://lukas-cloud-production.up.railway.app/api/cloud/push/send"));
    return sent.map(([, body]) => body);
  };
  const approval = async (age = 60, more = {}) => (await sql(`INSERT INTO lukas_approvals(tool,risk_tier,arguments_hash,arguments_preview,policy_revision,status,created_at,expires_at)
    VALUES('send_email','R2','h','An Anna: geheim',$1,$2,now()-$3::int*interval '1 second',now()+$4::int*interval '1 minute') RETURNING id`, [more.revision ?? m.APPROVAL_REVISION, more.status ?? "pending", age, more.minutes ?? 30]))[0].id;
  const notice = async (age = 60) => (await sql("INSERT INTO lukas_meldungen(betreff,text,created_at) VALUES('Frage','Geheimer Text',now()-$1::int*interval '1 second') RETURNING id", [age]))[0].id;

  // Without a phone nothing leaves the server.
  await approval(); await notice();
  assert.deepEqual(await look(), []);
  for (const ticket of [undefined, "", "a", phone("a") + "a", phone("ä"), 5]) for (const method of ["PUT", "DELETE"]) assert.equal(await call(method, "", { ticket }), 400);

  // What lay there before stays quiet, what comes rings once.
  assert.equal(await call("PUT", "", { ticket: phone("a") }), 204);
  assert.deepEqual(await look(), []);
  await approval(2);
  assert.deepEqual(await look(), [], "somebody may be deciding at the dashboard right now");
  await approval(60, { status: "allowed" }); await approval(60, { minutes: -1 }); await approval(60, { revision: "old" });
  assert.deepEqual(await look(), [], "nothing of this waits");
  const newest = await approval();
  const both = await look(2);
  const endpoint = "http://127.0.0.1:" + server.address().port + "/api/lukas/approvals";
  const list = async () => (await fetch(endpoint)).json();
  const reference = (await list()).find(row=>row.id === newest).notificationRef;
  assert.match(reference, /^other\.[1-9]\d*\.[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(both, [{ ticket: phone("a"), kind: "decision", badge: 4, reference }], "once, even with two instances, no free text");
  assert.doesNotMatch(JSON.stringify(both), /Anna|geheim|send_email/);
  assert.deepEqual(await sql("SELECT approval_id FROM lukas_push_devices"), [{ approval_id: newest }]);
  assert.deepEqual(await look(), []);
  await notice();
  assert.deepEqual(await look(), [{ ticket: phone("a"), kind: "news", badge: 5 }]);

  const decide = async (id, action, notificationRef) => (await fetch(endpoint + "/" + id + "/" + action, {
    method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({notificationRef})
  })).status;
  const other = await approval();
  await sql("UPDATE lukas_approvals SET tool='ruf_an' WHERE id=$1",[other]);
  const [callNotice] = await look();
  assert.match(callNotice.reference, /^call\.[1-9]\d*\.[a-zA-Z0-9_-]{43}$/);
  assert.equal(await decide(other,"allow",reference),404);
  assert.equal(await decide(other,"deny",callNotice.reference),200);
  assert.equal(await decide(other,"allow",callNotice.reference),404);
  assert.equal(await decide(newest,"allow",reference),200);
  assert.equal(await decide(newest,"deny",reference),404);
  const stale = await approval();
  const [staleNotice] = await look();
  await sql("UPDATE lukas_approvals SET arguments_hash='different' WHERE id=$1",[stale]);
  assert.equal(await decide(stale,"allow",staleNotice.reference),404);
  await approval(); await approval();
  const parallel = await look(2);
  assert.equal(parallel.length,2);
  assert.equal(new Set(parallel.map(item => item.reference)).size,2);
  assert.deepEqual(await look(),[]);
  // An answer nobody waited for.
  const [{ id }] = await sql("INSERT INTO lukas_conversations(title) VALUES('Neu') RETURNING id");
  const write = async role => (await sql("INSERT INTO lukas_messages(conversation_id,role,content) VALUES($1,$2,'Geheim') RETURNING id", [id, role]))[0].id;
  const follow = (conversation, ticket = phone("a")) => call("POST", "/follow", { ticket, conversation });
  for (const wrong of [0, "x", undefined, 999999]) assert.equal(await follow(wrong), 404);
  assert.equal(await follow(id, phone("z")), 404);
  await write("user"); await write("assistant"); await write("user");
  assert.equal(await follow(id), 204);
  assert.deepEqual(await look(), []);
  await write("assistant");
  assert.deepEqual(await look(2), [{ ticket: phone("a"), kind: "answer", conversation: id }]);
  assert.deepEqual(await look(), []);
  await write("user"); await follow(id);
  await sql("UPDATE lukas_conversations SET seen_message_id=$2 WHERE id=$1", [id, await write("assistant")]);
  assert.deepEqual(await look(), [], "it was looked at");
  await write("user"); await follow(id); await write("assistant");
  await sql("UPDATE lukas_push_devices SET follow_since=now()-interval '2 hours'");
  assert.deepEqual(await look(), [], "too long ago");

  // The service is away, refuses, or does not know the phone any more.
  for (const trouble of ["down", 429, 500]) { status = trouble; await notice(); assert.equal((await look()).length, 1); }
  assert.equal((await sql("SELECT 1 FROM lukas_push_devices")).length, 1);
  status = 404; await notice(); await look();
  assert.equal((await sql("SELECT 1 FROM lukas_push_devices")).length, 0);
  status = 204;

  // Ten phones are enough, and one that says goodbye is gone.
  for (const letter of "bcdefghijklm") assert.equal(await call("PUT", "", { ticket: phone(letter) }), 204);
  assert.deepEqual((await sql("SELECT ticket FROM lukas_push_devices ORDER BY ticket")).map(row => row.ticket[0]).join(""), "defghijklm");
  assert.equal(await call("DELETE", "", { ticket: phone("d") }), 204);
  assert.equal((await sql("SELECT 1 FROM lukas_push_devices")).length, 9);

  // Switched off, nothing goes out and no phone is taken.
  process.env.LUKAS_PUSH_RELAY = "off";
  await notice();
  assert.deepEqual(await look(), []);
  assert.equal(await call("PUT", "", { ticket: phone("n") }), 404);
  m.startPush(); m.stopPush();
  delete process.env.LUKAS_PUSH_RELAY;
  m.startPush(); m.startPush(); m.stopPush(); m.stopPush();
  console.log("OK — Notifications: once per phone and approval, bound decisions, no message text, gone with the app.");
} finally {
  server?.close(); server?.closeAllConnections?.();
  await m?.pool.end().catch(() => {});
  await fixture?.close?.();
  await rm(dir, { recursive: true, force: true });
}
