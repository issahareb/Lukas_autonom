// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The list of chats against a real PostgreSQL and the real routes: which chat is on top, where Lukas
 * works, and where an answer waits that nobody has looked at.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import pg from "pg";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = await mkdtemp(join(process.cwd(), ".check-chats-"));
let fixture, server, m, db;
try {
  fixture = await createTestDatabase();
  process.env.DATABASE_URL = fixture.url;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  const out = join(dir, "e.mjs");
  await build({
    stdin: {
      contents: [
        "export { default as history } from './artifacts/api-server/src/routes/conversation-history';",
        "export { runningTurns } from './artifacts/api-server/src/lib/chat-work-state';",
        "export { pool } from '@workspace/db';",
        "export { default as express } from 'express';",
      ].join("\n"),
      resolveDir: process.cwd(),
    },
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
  app.use("/api", m.history);
  server = await new Promise(ok => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/anthropic/conversations`;
  db = new pg.Client({ connectionString: fixture.url }); db.on("error", () => {}); await db.connect();
  const call = async (method, path = "", body) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, json: r.status === 204 ? undefined : await r.json() };
  };
  const say = async (chat, role, text, ago = 0) => (await db.query(
    "INSERT INTO lukas_messages (conversation_id, role, content, created_at) VALUES ($1,$2,$3, now() - make_interval(mins => $4)) RETURNING id", [chat, role, text, ago])).rows[0].id;
  const list = async () => (await call("GET")).json.map(c => [c.id, c.running, c.unread]);

  assert.equal((await call("POST", "", {})).status, 400);
  const { json: first } = await call("POST", "", { title: "Chat 14:05" });
  assert.deepEqual(Object.keys(first).sort(), ["createdAt", "id", "title"], "what was seen is nobody's business but the list's");
  const { json: second } = await call("POST", "", { title: "Zweiter" });
  assert.deepEqual(await list(), [[second.id, false, false], [first.id, false, false]], "an empty chat is not unread");

  // The chat with the newest message is on top.
  await say(first.id, "user", "Wie wird das Wetter?");
  assert.deepEqual(await list(), [[first.id, false, false], [second.id, false, false]], "an own question is not unread");
  assert.equal((await call("GET")).json[0].title, "Wie wird das Wetter?");

  // While he works there is nothing to read yet. Then an answer waits.
  m.runningTurns.set(first.id, Date.now());
  const answer = await say(first.id, "assistant", "Sonnig.");
  assert.deepEqual((await list())[0], [first.id, true, false]);
  m.runningTurns.delete(first.id);
  assert.deepEqual((await list())[0], [first.id, false, true]);
  assert.equal((await call("GET", "/" + first.id)).status, 200);
  assert.equal((await list())[0][2], true, "loading is not looking: the app also loads in the background");

  // Looked at up to a message. A later one stays new, and an older window takes nothing back.
  assert.equal((await call("POST", `/${first.id}/seen`, { messageId: answer })).status, 204);
  assert.equal((await list())[0][2], false);
  const next = await say(first.id, "assistant", "Und morgen Regen.");
  await call("POST", `/${first.id}/seen`, { messageId: answer });
  assert.equal((await list())[0][2], true);
  assert.equal((await call("POST", `/${first.id}/seen`)).status, 204, "without a number everything counts");
  await call("POST", `/${first.id}/seen`, { messageId: 1 });
  assert.equal((await list())[0][2], false);
  assert.equal((await db.query("SELECT seen_message_id FROM lukas_conversations WHERE id=$1", [first.id])).rows[0].seen_message_id, next);
  // A number from nowhere does not hide what comes later.
  await call("POST", `/${second.id}/seen`, { messageId: 2147483647 });
  await say(second.id, "assistant", "Neu.");
  assert.deepEqual((await list())[0], [second.id, false, true]);

  // Chats from before stay unmarked until somebody opens them.
  const { rows: [old] } = await db.query("INSERT INTO lukas_conversations (title) VALUES ('Alt') RETURNING id");
  await say(old.id, "assistant", "Von früher.", 60);
  assert.deepEqual((await list()).at(-1), [old.id, false, false]);
  await call("POST", `/${old.id}/seen`);
  await say(old.id, "assistant", "Etwas Neues.");
  assert.deepEqual((await list())[0], [old.id, false, true]);

  for (const [path, body, status] of [["/0/seen", {}, 400], ["/abc/seen", {}, 400], ["/999999/seen", {}, 404], [`/${old.id}/seen`, { messageId: "1" }, 400], [`/${old.id}/seen`, { messageId: 0 }, 400], [`/${old.id}/seen`, { messageId: 2147483648 }, 400]])
    assert.equal((await call("POST", path, body)).status, status, path + JSON.stringify(body));
  // An open chat asks again and again. Only a change costs the whole chat.
  const open = mark => fetch(`${base}/${first.id}`, { headers: mark ? { "if-none-match": mark } : {} });
  let mark = (await open()).headers.get("etag");
  assert.ok(mark);
  const same = await open(mark);
  assert.deepEqual([same.status, await same.text()], [304, ""]);
  const changes = [
    ["a new message", () => say(first.id, "user", "Noch etwas.")],
    ["another text of the same length", () => db.query("UPDATE lukas_messages SET content='Noch anders' WHERE conversation_id=$1 AND content='Noch etwas.'", [first.id])],
    ["the start of work", () => m.runningTurns.set(first.id, Date.now())],
    ["the end of work", () => m.runningTurns.delete(first.id)],
    ["a removed message", () => db.query("DELETE FROM lukas_messages WHERE id=$1", [next])],
  ];
  for (const [what, change] of changes) {
    await change();
    const r = await open(mark), body = await r.json();
    assert.equal(r.status, 200, what); assert.ok(body.messages.length);
    assert.notEqual(r.headers.get("etag"), mark, what); mark = r.headers.get("etag");
  }
  await say(second.id, "user", "Woanders.");
  assert.equal((await open(mark)).status, 304, "another chat changes nothing here");
  assert.equal((await db.query("SELECT 1 FROM pg_indexes WHERE indexname='lukas_messages_conversation_idx'")).rowCount, 1);
  console.log("PASS list of chats against PostgreSQL.");
} finally {
  server?.close(); server?.closeAllConnections?.();
  await db?.end().catch(() => {});
  await m?.pool.end().catch(() => {});
  await fixture?.close?.();
  await rm(dir, { recursive: true, force: true });
}
