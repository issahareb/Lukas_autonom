// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Multiple instances against a real PostgreSQL (OPS-01/OPS-02): - two independent module instances
 * (= two processes) share a database - emergency stop on A acts on B immediately (NOTIFY), not only
 * after 15 s - stopping a conversation on A arrives at B, not double at A - foreign / ruptured
 * messages on the channel are discarded - roles: web does not start Background work, worker and
 * everything already Needs ADMIN_DATABASE_URL.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";
import { pathToFileURL } from "node:url";
import pg from "pg";

let fixture;
const dir = await mkdtemp(join(process.cwd(), ".check-instance-bus-"));
const wait = async (condition, ms = 10000) => { const until = Date.now() + ms; while (Date.now() < until) { if (condition()) return true; await new Promise((r) => setTimeout(r, 25)); } return condition(); };
let a, b;
try {
  fixture = await createTestDatabase();
  const url = new URL(fixture.url);
  process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);

  const out = join(dir, "bus.mjs");
  await build({
    stdin: { contents: "export * from './artifacts/api-server/src/lib/instance-bus';export * from './artifacts/api-server/src/lib/emergency-stop';export * from './artifacts/api-server/src/lib/emergency-stop-state';export * from './artifacts/api-server/src/lib/chat-work-state';export {pool} from '@workspace/db';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(x) { x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") })); } }],
  });
  // Two imports with different suffix = two separate modules, like two processes.
  a = await import(pathToFileURL(out).href + "?instance=a");
  b = await import(pathToFileURL(out).href + "?instance=b");
  // DROP ... WITH (FORCE) when excavating must not cause dormant connections to crash.
  a.pool.on("error", () => {}); b.pool.on("error", () => {});
  assert.notEqual(a.INSTANZ_ID, b.INSTANZ_ID);

  const recipient = (m) => ({ notstopp: () => m.ladeNotstopp(), stopp: m.stopConversationWork });
  a.starteInstanzBus(recipient(a), 200); b.starteInstanzBus(recipient(b), 200);
  assert.ok(await wait(() => a.instanzBusVerbunden() && b.instanzBusVerbunden()), "Both instances are with");

  // Emergency stop: A sets, B notices it without matching timer
  assert.equal(b.notstoppAktiv(), false);
  const t0 = Date.now();
  await a.setzeNotstopp(true, "Test über Instanzen");
  assert.ok(await wait(() => b.notstoppAktiv()), "Not stop arrives at B");
  // 10 s margin for utilized CI machines; the back-fall adjustment only after 15 s.
  assert.ok(Date.now() - t0 < 10000, "within seconds, not after 15");
  assert.equal(b.notstoppGrund(), "Test über Instanzen");
  await a.setzeNotstopp(false);
  assert.ok(await wait(() => !b.notstoppAktiv()), "Aufheben kommt ebenso an");

  // Stop a Conversation
  a.stopConversationWork(42); await a.sendeEreignis({ art: "stopp", conversationId: 42 });
  assert.ok(await wait(() => b.stoppWuensche.has(42)), "Stop arrives at B");
  assert.ok(a.stoppWuensche.has(42), "A has it locally");

  // A late stop sent by a different instance must not cancel the next mobile turn.
  const previous = "00000000-0000-4000-8000-000000000001";
  const current = "00000000-0000-4000-8000-000000000002";
  const release = b.beginDashboardTurn(43, current);
  await a.sendEvent({ art: "stopp", conversationId: 43, turnKey: previous });
  // NOTIFY preserves commit order. Wait for a marker instead of relying on a sleep.
  await a.sendEvent({ art: "stopp", conversationId: 44 });
  assert.ok(await wait(() => b.stopWishes.has(44)), "marker received");
  assert.equal(b.stopWishes.has(43), false, "old key ignored");
  await a.sendEvent({ art: "stopp", conversationId: 43, turnKey: current });
  assert.ok(await wait(() => b.stopWishes.has(43)), "matching key stops the turn");
  release();
  b.stopWishes.delete(43);
  b.stopWishes.delete(44);

  // Strangers on the Channel
  const fremd = new pg.Client({ connectionString: url.toString() }); await fremd.connect();
  await fremd.query("SELECT pg_notify('lukas_ereignis', $1)", ['{"art":"stopp","conversationId":"1; DROP","von":"x"}']);
  await fremd.query("SELECT pg_notify('lukas_ereignis', 'kein json')");
  await fremd.query("SELECT pg_notify('lukas_ereignis', $1)", ['{"art":"beliebig","von":"x"}']);
  await fremd.end();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([...b.stoppWuensche], [42], "Broken messages do not change anything");
  assert.equal(a.leseUmschlag('{"art":"stopp","conversationId":0,"von":"x"}'), null);
  assert.deepEqual(a.leseUmschlag('{"art":"notstopp","von":"x","extra":1}'), { art: "notstopp", von: "x" });

  // Rollen
  assert.equal(a.lukasRolle({}), "alles");
  assert.equal(a.lukasRolle({ LUKAS_ROLLE: " Web " }), "web");
  assert.equal(a.lukasRolle({ LUKAS_ROLLE: "quatsch" }), "alles");
  assert.equal(a.hintergrundHier({ LUKAS_ROLLE: "web" }), false);
  assert.equal(a.hintergrundHier({ LUKAS_ROLLE: "worker" }), true);
  assert.equal(a.hintergrundHier({}), true);

  console.log("PASS instance bus (PostgreSQL): emergency stop and stop over instances in seconds, third-party messages discarded, rolls web/worker/everything");
} catch (e) {
  console.error("TESTFEHLER:", e?.message); console.error(String(e?.stack).split("\n").filter((l) => l.includes(" at ")).slice(0, 3).join("\n")); process.exitCode = 1;
} finally {
  await a?.stoppeInstanzBus().catch(() => {}); await b?.stoppeInstanzBus().catch(() => {});
  await a?.pool.end().catch(() => {}); await b?.pool.end().catch(() => {});
  try { await fixture?.close(); } finally { await rm(dir, { recursive: true, force: true }); }
}
