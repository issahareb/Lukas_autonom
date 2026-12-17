// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Not-Stopp, Startsperre und Aktionsbuch, isoliert ohne Datenbank.
 *
 * Zugesagt wird:
 *   1. Not-Stopp und gescheiterte Startpruefung halten selbst gestartete Arbeit an,
 *      auch die Ziel-Ereignis-Ausnahme.
 *   2. Aufgehoben laeuft alles wieder, ohne Neustart.
 *   3. Eine Aktion ohne Abschluss ("unklar") wird nicht blind wiederholt.
 *   4. Erfolgreiche und sauber gescheiterte Aktionen duerfen erneut laufen.
 *   5. Ist das Buch nicht erreichbar, laeuft die Aktion nicht (fail-closed).
 *   6. Ein Netzfehler mitten in der Aktion heisst "unklar", nicht "fehlgeschlagen".
 *   7. Der Werkzeug-Dispatcher prueft den Not-Stopp vor der Policy.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".notstopp-check-"));
const stub = "export const db={}; export const pool={}; export const aktionenTable={}; export const notstoppTable={};" +
  "export const and=()=>{}; export const eq=()=>{}; export const desc=()=>{}; export const inArray=()=>{}; export const gte=()=>{}; export const lt=()=>{}; export const versandTable={};" +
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
    stdin: { contents: 'export * from "./src/lib/notstopp-zustand.ts"; export * from "./src/lib/background-pause.ts"; export * from "./src/lib/aktionsbuch.ts";', resolveDir: process.cwd(), loader: "ts" },
    outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "silent", plugins: [plugin],
  });
  const m = await import(pathToFileURL(out).href);

  process.env.LUKAS_SUPERVISION = "true"; process.env.LUKAS_GOAL_EVENTS_ONLY = "true"; process.env.LUKAS_BACKGROUND_PAUSED = "false";
  assert.equal(m.goalEventsOnly(), true); assert.equal(m.backgroundPaused(), false);
  m.setzeNotstoppZustand(true, "Test");
  assert.equal(m.backgroundPaused(), true, "Not-Stopp pausiert Hintergrundarbeit");
  assert.equal(m.goalEventsOnly(), false, "Ziel-Ereignis-Ausnahme gilt nicht gegen den Not-Stopp");
  assert.equal(m.goalEventsKonfiguriert(), true, "Startentscheidung bleibt bei der Konfiguration");
  assert.match(m.notstoppMeldung("ruf_an"), /NOT-STOPP AKTIV.*ruf_an.*Test/);
  ok("Not-Stopp haelt selbst gestartete Arbeit und die Ereignis-Ausnahme an");
  m.setzeNotstoppZustand(false);
  assert.equal(m.backgroundPaused(), false); assert.equal(m.goalEventsOnly(), true); assert.equal(m.notstoppGrund(), "");
  ok("Aufheben wirkt ohne Neustart");
  m.sperreSelbststart("Probe fehlgeschlagen");
  assert.equal(m.backgroundPaused(), true); assert.equal(m.goalEventsOnly(), false); assert.equal(m.startsperreGrund(), "Probe fehlgeschlagen");
  ok("Gescheiterte Startpruefung sperrt nur Selbststart (Prozess laeuft weiter)");

  // Aktionsbuch mit Speicher-Attrappe.
  const rows = [];
  const buch = {
    async offeneUnklare(w, fp) { return rows.filter(r => r.w === w && r.fp === fp && r.status === "unklar"); },
    async reserviere(w, fp) { rows.push({ id: rows.length + 1, w, fp, status: "reserviert" }); return rows.length; },
    async schliesse(id, status, ergebnis) { const r = rows[id - 1]; if (r.status === "reserviert") Object.assign(r, { status, ergebnis }); },
  };
  let effekte = 0;
  const arbeit = async () => { effekte++; return "angerufen"; };
  assert.equal(await m.mitAktionsbuch("ruf_an", { nummer: "1", anlass: "x" }, 1, arbeit, buch), "angerufen");
  assert.equal(rows[0].status, "erfolgreich");
  assert.equal(await m.mitAktionsbuch("ruf_an", { anlass: "x", nummer: "1" }, 1, arbeit, buch), "angerufen");
  assert.equal(effekte, 2); assert.equal(rows[0].fp, rows[1].fp, "Argumentreihenfolge aendert den Fingerabdruck nicht");
  ok("Erfolgreiche Aktion darf erneut laufen; Fingerabdruck ist reihenfolgeunabhaengig");

  const netz = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  await assert.rejects(m.mitAktionsbuch("ruf_an", { nummer: "2" }, 1, async () => { effekte++; throw netz; }, buch));
  assert.equal(rows.at(-1).status, "unklar");
  const vorher = effekte;
  const antwort = await m.mitAktionsbuch("ruf_an", { nummer: "2" }, 1, arbeit, buch);
  assert.match(antwort, /NICHT AUSGEFUEHRT.*unklar/); assert.equal(effekte, vorher, "unklare Aktion wird nicht wiederholt");
  ok("Netzfehler heisst unklar; dieselbe Aktion bleibt bis zur Klaerung gesperrt");

  await assert.rejects(m.mitAktionsbuch("ruf_an", { nummer: "3" }, 1, async () => { throw new Error("Kontakt nicht freigegeben"); }, buch));
  assert.equal(rows.at(-1).status, "fehlgeschlagen");
  assert.equal(await m.mitAktionsbuch("ruf_an", { nummer: "3" }, 1, arbeit, buch), "angerufen");
  ok("Sauber gescheiterte Aktion darf erneut versucht werden");

  const kaputt = { ...buch, async offeneUnklare() { throw new Error("db down"); } };
  const v2 = effekte;
  assert.match(await m.mitAktionsbuch("ruf_an", { nummer: "4" }, 1, arbeit, kaputt), /Aktionsbuch .*nicht erreichbar/);
  assert.equal(effekte, v2);
  ok("Buch nicht erreichbar: Aktion laeuft nicht (fail-closed)");

  assert.ok(m.brauchtAktionsbuch("ruf_an") && m.brauchtAktionsbuch("mcp__x__send") && m.brauchtAktionsbuch("execute_on_host"));
  assert.ok(!m.brauchtAktionsbuch("query_memory") && !m.brauchtAktionsbuch("email_send"), "E-Mail hat die eigene Versandsperre");
  ok("Aussenwirkungs-Werkzeuge sind erfasst");

  // Dispatcher: Not-Stopp vor Policy, Aktionsbuch nach Policy.
  const src = readFileSync("src/lib/lukas-tools.ts", "utf8");
  const exec = src.slice(src.indexOf("export async function executeLukasTool("), src.indexOf("async function fuehreWerkzeugAus("));
  assert.ok(exec.indexOf("notstoppAktiv()") > 0 && exec.indexOf("notstoppAktiv()") < exec.indexOf("checkPolicy("), "Not-Stopp vor der Policy");
  assert.ok(exec.indexOf("mitAktionsbuch(") > exec.indexOf("checkPolicy("), "Aktionsbuch erst nach der Freigabe");
  const rueck = readFileSync("src/lib/rueckrufe.ts", "utf8");
  assert.ok(rueck.indexOf("if (notstoppAktiv()) return;") < rueck.indexOf("SET status='startet'"), "Rueckrufe starten nichts im Not-Stopp");
  const index = readFileSync("src/index.ts", "utf8");
  assert.ok(!/Goal release gate failed[\s\S]{0,80}process\.exit\(1\)/.test(index) && index.includes("sperreSelbststart(grund)"), "Startpruefung beendet den Prozess nicht mehr");
  ok("Dispatcher, Rueckrufe und Start sind verdrahtet");
  console.log(`OK — Not-Stopp und Aktionsbuch: ${checks} Pruefungen.`);
} finally {
  for (const k of ["LUKAS_SUPERVISION", "LUKAS_GOAL_EVENTS_ONLY", "LUKAS_BACKGROUND_PAUSED"]) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  rmSync(dir, { recursive: true, force: true });
}
