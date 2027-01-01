// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Emergency stop, start lock and action book, isolated without database. Promise: 1. emergency stop
 * and failed start check stop self-started work, including the target event exception. 2. An action
 * without a conclusion ("unclear") is not repeated blindly. 4. Successful and neatly failed actions
 * are allowed to run again. 5. If the book is not reachable, the action does not run (fail-closed).
 * 6. A network failure in the middle of the action is called "unclear", not "failed". 7.The tool
 * dispatcher checks the emergency stop before the policy.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".notstopp-check-"));
const stub = "export const db={}; export const pool={}; export const actionsTable={}; export const emergencyStopTable={};" +
  "export const and=()=>{}; export const eq=()=>{}; export const desc=()=>{}; export const inArray=()=>{}; export const gte=()=>{}; export const lt=()=>{}; export const deliveryTable={};" +
  "export const logger={info(){},warn(){},error(){}};";
const plugin = { name: "stubs", setup(b) {
  b.onResolve({ filter: /^(@workspace\/db|drizzle-orm|\.\/logger)$/ }, () => ({ path: "stub", namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: stub, loader: "js" }));
} };
const env = { ...process.env };
let checks = 0;
const ok = (name) => { checks++; console.log("  OK " + name); };
try {
  const out = join(dir, "bundle.mjs");
  await build({
    stdin: { contents: 'export * from "./src/lib/emergency-stop-state.ts"; export * from "./src/lib/background-pause.ts"; export * from "./src/lib/action-ledger.ts";', resolveDir: process.cwd(), loader: "ts" },
    outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "silent", plugins: [plugin],
  });
  const m = await import(pathToFileURL(out).href);

  process.env.LUKAS_SUPERVISION = "true"; process.env.LUKAS_GOAL_EVENTS_ONLY = "true"; process.env.LUKAS_BACKGROUND_PAUSED = "false";
  assert.equal(m.goalEventsOnly(), true); assert.equal(m.backgroundPaused(), false);
  m.setzeNotstoppZustand(true, "Test");
  assert.equal(m.backgroundPaused(), true, "Not-Stopp pausiert Hintergrundarbeit");
  assert.equal(m.goalEventsOnly(), false, "Target event exception does not apply to emergency stop");
  assert.equal(m.goalEventsKonfiguriert(), true, "Start decision remains with the configuration");
  assert.match(m.notstoppMeldung("ruf_an"), /NOT-STOPP AKTIV.*ruf_an.*Test/);
  ok("Emergency Stop stops self-started work and the event exception");
  m.setzeNotstoppZustand(false);
  assert.equal(m.backgroundPaused(), false); assert.equal(m.goalEventsOnly(), true); assert.equal(m.notstoppGrund(), "");
  ok("Lifting works without restart");
  m.sperreSelbststart("Probe fehlgeschlagen");
  assert.equal(m.backgroundPaused(), true); assert.equal(m.goalEventsOnly(), false); assert.equal(m.startsperreGrund(), "Probe fehlgeschlagen");
  ok("Failed start test only blocks self-start (process continues)");

  // Action book with memory dummy.
  const rows = [];
  const book = {
    async offeneUnklare(w, fp) { return rows.filter(r => r.w === w && r.fp === fp && r.status === "unklar"); },
    async reserviere(w, fp) { rows.push({ id: rows.length + 1, w, fp, status: "reserviert" }); return rows.length; },
    async schliesse(id, status, result) { const r = rows[id - 1]; if (r.status === "reserviert") Object.assign(r, { status, ergebnis: result }); },
  };
  let effects = 0;
  const work = async () => { effects++; return "angerufen"; };
  assert.equal(await m.mitAktionsbuch("ruf_an", { nummer: "1", anlass: "x" }, 1, work, book), "angerufen");
  assert.equal(rows[0].status, "erfolgreich");
  assert.equal(await m.mitAktionsbuch("ruf_an", { anlass: "x", nummer: "1" }, 1, work, book), "angerufen");
  assert.equal(effects, 2); assert.equal(rows[0].fp, rows[1].fp, "Argument order does not change fingerprint");
  ok("Successful action may run again; fingerprint is independent of order");

  const network = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  await assert.rejects(m.mitAktionsbuch("ruf_an", { nummer: "2" }, 1, async () => { effects++; throw network; }, book));
  assert.equal(rows.at(-1).status, "unklar");
  const before = effects;
  const answer = await m.mitAktionsbuch("ruf_an", { nummer: "2" }, 1, work, book);
  assert.match(answer, /NICHT AUSGEFUEHRT.*unklar/); assert.equal(effects, before, "Unclear action is not repeated");
  ok("Network error means unclear; the same action remains blocked until the closure");

  await assert.rejects(m.mitAktionsbuch("ruf_an", { nummer: "3" }, 1, async () => { throw new Error("Kontakt nicht freigegeben"); }, book));
  assert.equal(rows.at(-1).status, "fehlgeschlagen");
  assert.equal(await m.mitAktionsbuch("ruf_an", { nummer: "3" }, 1, work, book), "angerufen");
  ok("Clean failed action may be tried again");

  const uncertainBrowser = { ...book, async offeneUnklare() { return [{ id: 63, conversation: 7 }]; } };
  const browserPlan = { sitzung: "one", schritte: [{ art: "klicke", wahl: "Submit" }] };
  const sameChat = await m.mitAktionsbuch("browser_do", browserPlan, 7, work, uncertainBrowser);
  assert.match(sameChat, /NICHT AUSGEFUEHRT.*Browseraktion #63.*unklar/);
  assert.match(sameChat, /Aktionskarte direkt in diesem Chat/);
  assert.doesNotMatch(sameChat, /Submit|Dashboard/);
  for (const chat of [8, undefined, -7]) {
    const other = await m.mitAktionsbuch("browser_do", browserPlan, chat, work, uncertainBrowser);
    assert.doesNotMatch(other, /#63|Submit|Aktionskarte/);
  }
  assert.equal(effects, before + 1, "no repeated click, including from another conversation");

  const broken = { ...book, async offeneUnklare() { throw new Error("db down"); } };
  const v2 = effects;
  assert.match(await m.mitAktionsbuch("ruf_an", { nummer: "4" }, 1, work, broken), /Aktionsbuch .*nicht erreichbar/);
  assert.equal(effects, v2);
  ok("Book not reachable: action does not run (fail-closed)");
  const missingAck = { ...book, async schliesse() { throw Error("database lost"); } };
  const claim = await m.mitAktionsbuch("mcp_call", { tool: "order" }, 1, work, missingAck);
  assert.equal(JSON.parse(claim).status,"uncertain","Never turn a failed durable acknowledgement into success");

  assert.ok(m.brauchtAktionsbuch("ruf_an") && m.brauchtAktionsbuch("mcp__x__send") && m.brauchtAktionsbuch("execute_on_host"));
  assert.ok(!m.brauchtAktionsbuch("query_memory") && m.brauchtAktionsbuch("email_send"), "Email uses the ledger and its delivery lock");
  ok("External impact tools are captured");

  // Dispatcher: Not-Stop before policy, Action book after policy.
  const src = readFileSync("src/lib/lukas-tools.ts", "utf8");
  const exec = src.slice(src.indexOf("export async function executeLukasTool("), src.indexOf("async function runToolImplementation("));
  assert.ok(exec.indexOf("emergencyStopActive()") > 0 && exec.indexOf("emergencyStopActive()") < exec.indexOf("checkPolicy("), "Not-Stop before the policy");
  assert.ok(exec.indexOf("withActionLedger(") > exec.indexOf("checkPolicy("), "Record the action in the ledger only after the policy check");
  const back = readFileSync("src/lib/callbacks.ts", "utf8");
  assert.ok(back.indexOf("if (emergencyStopActive()) return;") < back.indexOf("SET status='startet'"), "Calls do not start in the emergency stop");
  const index = readFileSync("src/index.ts", "utf8");
  assert.ok(!/Goal release gate failed[\s\S]{0,80}process\.exit\(1\)/.test(index) && index.includes("lockAutoStart(reason)"), "Start test does not end the process anymore");
  ok("Dispatcher, Callbacks and Start are Wired");
  console.log(`OK — Not-Stopp und Aktionsbuch: ${checks} Pruefungen.`);
} finally {
  for (const k of ["LUKAS_SUPERVISION", "LUKAS_GOAL_EVENTS_ONLY", "LUKAS_BACKGROUND_PAUSED"]) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  rmSync(dir, { recursive: true, force: true });
}
