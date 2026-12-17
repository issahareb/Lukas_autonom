// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Mehrere Instanzen gegen ein echtes PostgreSQL (OPS-01/OPS-02):
 *   - zwei unabhaengige Modulinstanzen (= zwei Prozesse) teilen eine Datenbank
 *   - Not-Stopp auf A wirkt auf B sofort (NOTIFY), nicht erst nach 15 s
 *   - Stopp einer Unterhaltung auf A kommt bei B an, nicht bei A doppelt
 *   - fremde/kaputte Nachrichten auf dem Kanal werden verworfen
 *   - Rollen: web startet keine Hintergrundarbeit, worker und alles schon
 * Braucht ADMIN_DATABASE_URL.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import pg from "pg";

const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error("ADMIN_DATABASE_URL for disposable PostgreSQL required");
const name = "instanz_bus_" + process.pid;
const admin = new pg.Client({ connectionString: adminUrl }); await admin.connect();
const dir = await mkdtemp(join(process.cwd(), ".instanz-bus-"));
const warte = async (bedingung, ms = 10000) => { const bis = Date.now() + ms; while (Date.now() < bis) { if (bedingung()) return true; await new Promise((r) => setTimeout(r, 25)); } return bedingung(); };
let a, b;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl); url.pathname = "/" + name; process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);

  const out = join(dir, "bus.mjs");
  await build({
    stdin: { contents: "export * from './artifacts/api-server/src/lib/instanz-bus';export * from './artifacts/api-server/src/lib/notstopp';export * from './artifacts/api-server/src/lib/notstopp-zustand';export * from './artifacts/api-server/src/lib/chat-work-state';export {pool} from '@workspace/db';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(x) { x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") })); } }],
  });
  // Zwei Importe mit verschiedenem Suffix = zwei getrennte Modulzustaende, wie zwei Prozesse.
  a = await import(out + "?instanz=a");
  b = await import(out + "?instanz=b");
  // DROP ... WITH (FORCE) beim Aufraeumen darf ruhende Verbindungen nicht zum Absturz machen.
  a.pool.on("error", () => {}); b.pool.on("error", () => {});
  assert.notEqual(a.INSTANZ_ID, b.INSTANZ_ID);

  const empfaenger = (m) => ({ notstopp: () => m.ladeNotstopp(), stopp: (id) => m.stopConversationWork(id) });
  a.starteInstanzBus(empfaenger(a), 200); b.starteInstanzBus(empfaenger(b), 200);
  assert.ok(await warte(() => a.instanzBusVerbunden() && b.instanzBusVerbunden()), "beide Instanzen hoeren mit");

  // Not-Stopp: A setzt, B merkt es ohne Abgleich-Timer
  assert.equal(b.notstoppAktiv(), false);
  const t0 = Date.now();
  await a.setzeNotstopp(true, "Test über Instanzen");
  assert.ok(await warte(() => b.notstoppAktiv()), "Not-Stopp kommt bei B an");
  // 10 s Spielraum fuer ausgelastete CI-Maschinen; der Rueckfall-Abgleich kaeme erst nach 15 s.
  assert.ok(Date.now() - t0 < 10000, "innerhalb von Sekunden, nicht erst nach 15");
  assert.equal(b.notstoppGrund(), "Test über Instanzen");
  await a.setzeNotstopp(false);
  assert.ok(await warte(() => !b.notstoppAktiv()), "Aufheben kommt ebenso an");

  // Stopp einer Unterhaltung
  a.stopConversationWork(42); await a.sendeEreignis({ art: "stopp", conversationId: 42 });
  assert.ok(await warte(() => b.stoppWuensche.has(42)), "Stopp kommt bei B an");
  assert.ok(a.stoppWuensche.has(42), "A hat ihn lokal");

  // Fremdes auf dem Kanal
  const fremd = new pg.Client({ connectionString: url.toString() }); await fremd.connect();
  await fremd.query("SELECT pg_notify('lukas_ereignis', $1)", ['{"art":"stopp","conversationId":"1; DROP","von":"x"}']);
  await fremd.query("SELECT pg_notify('lukas_ereignis', 'kein json')");
  await fremd.query("SELECT pg_notify('lukas_ereignis', $1)", ['{"art":"beliebig","von":"x"}']);
  await fremd.end();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([...b.stoppWuensche], [42], "kaputte Nachrichten aendern nichts");
  assert.equal(a.leseUmschlag('{"art":"stopp","conversationId":0,"von":"x"}'), null);
  assert.deepEqual(a.leseUmschlag('{"art":"notstopp","von":"x","extra":1}'), { art: "notstopp", von: "x" });

  // Rollen
  assert.equal(a.lukasRolle({}), "alles");
  assert.equal(a.lukasRolle({ LUKAS_ROLLE: " Web " }), "web");
  assert.equal(a.lukasRolle({ LUKAS_ROLLE: "quatsch" }), "alles");
  assert.equal(a.hintergrundHier({ LUKAS_ROLLE: "web" }), false);
  assert.equal(a.hintergrundHier({ LUKAS_ROLLE: "worker" }), true);
  assert.equal(a.hintergrundHier({}), true);

  console.log("PASS Instanz-Bus (PostgreSQL): Not-Stopp und Stopp über Instanzen in Sekunden, Fremdnachrichten verworfen, Rollen web/worker/alles");
} catch (e) {
  console.error("TESTFEHLER:", e?.message); console.error(String(e?.stack).split("\n").filter((l) => l.includes(" at ")).slice(0, 3).join("\n")); process.exitCode = 1;
} finally {
  await a?.stoppeInstanzBus().catch(() => {}); await b?.stoppeInstanzBus().catch(() => {});
  await a?.pool.end().catch(() => {}); await b?.pool.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); await rm(dir, { recursive: true, force: true });
}
