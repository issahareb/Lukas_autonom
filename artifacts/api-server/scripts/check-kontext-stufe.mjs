// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Dynamisches Kontextfenster (lib/lukas-core/src/modell/kontext-stufe.ts).
 *
 * Teuer wird es, wenn das Fenster bei jeder Kleinigkeit gleich aufs Maximum
 * springt, wenn es innerhalb einer Aufgabe wieder schrumpft (Cache weg), wenn
 * "fest" doch waechst, wenn eine hoehere Stufe weniger zeigt als Stufe 0 oder
 * die Obergrenze des Modells reisst, und wenn Coder oder Chat die Stufe zwar
 * berechnen, aber nicht an den Modellaufruf geben.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const lies = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".kontextstufe-check-"));
try {
  const attrappe = join(dir, "attrappe.mjs");
  writeFileSync(attrappe, `
export const pool = { query: async () => ({ rows: [] }) }; export const db = {}; export default {};
export const logger = { info(){}, warn(){}, error(){}, debug(){}, child() { return logger; } };
`);
  const kern = (f) => join(process.cwd(), "../../lib/lukas-core/src/modell", f);
  const eintrag = join(dir, "e.ts");
  writeFileSync(eintrag, `
export * from "${kern("kontext-stufe.ts")}";
export { verdichteWerkzeugErgebnisse, VERDICHTET_MARKE } from "${kern("verdichten.ts")}";
export { passeKontextAn } from "${kern("context-window.ts")}";
`);
  const out = join(dir, "k.mjs");
  await build({
    entryPoints: [eintrag], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
    packages: "external",
    plugins: [{ name: "a", setup(b) { b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({ path: attrappe })); } }],
  });
  const k = await import(`file://${out}`);

  // ── Regler ───────────────────────────────────────────────────────────
  const r = new k.KontextRegler();
  assert.equal(r.einstellung.stufe, 0, "jede Aufgabe beginnt auf Stufe 0");
  assert.equal(r.melde("nachgelesen", 3), true, "ein Signal hebt an");
  assert.equal(r.einstellung.stufe, 1);
  assert.equal(r.melde("fehlrunden", 5), false, "nicht schon 2 Runden spaeter wieder: ein Ausreisser bezahlt nicht das Maximum");
  assert.equal(r.melde("fenster_voll", 3 + k.ABSTAND), true, "nach dem Abstand die naechste Stufe");
  assert.equal(r.einstellung.stufe, 2);
  assert.equal(r.melde("nachgelesen", 100), false, "Stufe 2 ist das Maximum");
  assert.deepEqual(r.bericht().anhebungen.map((a) => a.signal), ["nachgelesen", "fenster_voll"], "der Bericht nennt Grund und Runde jeder Anhebung");
  assert.equal(new k.KontextRegler().einstellung.stufe, 0, "die naechste Aufgabe beginnt wieder klein");
  const fest = new k.KontextRegler(true);
  for (let i = 0; i < 100; i += 10) fest.melde("fenster_voll", i);
  assert.equal(fest.einstellung.stufe, 0, "fest bleibt auf Stufe 0");
  for (let i = 1; i < k.KONTEXT_STUFEN.length; i++) {
    const [a, b] = [k.KONTEXT_STUFEN[i - 1], k.KONTEXT_STUFEN[i]];
    assert.ok(b.faktor > a.faktor && b.geschont > a.geschont && b.abZeichen > a.abZeichen, "jede Stufe zeigt mehr als die vorige, in allen drei Groessen");
  }

  // ── Signale ──────────────────────────────────────────────────────────
  const sig = (o) => k.kontextSignaleDerRunde({ runde: 7, werkzeuge: [], fehlrunden: 0, ...o });
  assert.deepEqual(sig({}), [], "normale Runde: kein Signal, kostet nichts");
  assert.deepEqual(sig({ werkzeuge: ["bash", "lies_ergebnis"] }), ["nachgelesen"]);
  assert.deepEqual(sig({ fensterVoll: true }), ["fenster_voll"]);
  assert.deepEqual(sig({ fehlrunden: 1 }), [], "eine Fehlrunde ist noch kein Muster");
  assert.deepEqual(sig({ fehlrunden: 2 }), ["fehlrunden"]);
  assert.deepEqual(sig({ runde: 40 }), ["lange_arbeit"]);
  assert.deepEqual(sig({ runde: 41 }), [], "lange Arbeit meldet sich einmal, nicht in jeder Runde");

  // ── Verdichten je Stufe ──────────────────────────────────────────────
  const convo = [{ role: "user", content: "Aufgabe" }];
  for (let i = 0; i < 8; i++) {
    convo.push({ role: "assistant", content: null, tool_calls: [{ id: "t" + i, type: "function", function: { name: "bash", arguments: "{}" } }] });
    convo.push({ role: "tool", tool_call_id: "t" + i, content: `Ausgabe ${i} ` + "y".repeat(8000) });
  }
  const gekuerzt = (l) => l.filter((m) => m.role === "tool" && String(m.content).includes(k.VERDICHTET_MARKE)).length;
  const s0 = gekuerzt(k.verdichteWerkzeugErgebnisse(convo, false));
  const s1 = gekuerzt(k.verdichteWerkzeugErgebnisse(convo, false, k.KONTEXT_STUFEN[1]));
  assert.equal(s0, 6, "Stufe 0: alles ausser den 2 juengsten Ausgaben ueber 4.000 Zeichen wird gekuerzt");
  assert.equal(s1, 0, "Stufe 1: 8.000 Zeichen liegen unter der Kuerzungsschwelle, alles bleibt ganz");
  assert.equal(gekuerzt(k.verdichteWerkzeugErgebnisse(convo, false, { geschont: 0, abZeichen: 0 })), 6, "eine Stufe kann nie weniger zeigen als die Grundeinstellung");
  assert.ok(!convo.some((m) => String(m.content).includes(k.VERDICHTET_MARKE)), "der Verlauf selbst bleibt vollstaendig (nach einer Anhebung kommt alles wieder)");

  // ── Fenster je Stufe, Obergrenze ─────────────────────────────────────
  const verlauf = [{ role: "system", content: "S" }];
  for (let i = 0; i < 30; i++) verlauf.push({ role: "user", content: `F${i} ` + "z".repeat(5000) }, { role: "assistant", content: "A" });
  process.env.LUKAS_CONTEXT_MAX_CHARS = "30000";
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;
  const w1 = k.passeKontextAn(verlauf).weggelassen;
  const w4 = k.passeKontextAn(verlauf, 4).weggelassen;
  assert.ok(w1 > 0, "Stufe 0 schneidet und meldet es");
  assert.ok(w4 < w1, "Faktor 4 laesst weniger weg");
  process.env.LUKAS_CONTEXT_OBERGRENZE = "40000";
  const gedeckelt = k.passeKontextAn(verlauf, 4).weggelassen;
  assert.ok(gedeckelt > w4 && gedeckelt < w1, "die Obergrenze deckelt das Wachstum, ohne unter die Grundgrenze zu fallen");
  process.env.LUKAS_CONTEXT_OBERGRENZE = "1000";
  assert.equal(k.passeKontextAn(verlauf, 4).weggelassen, w1, "eine zu kleine Obergrenze senkt nie unter Stufe 0");
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;

  // ── Verdrahtung ──────────────────────────────────────────────────────
  const coder = lies("src/bench/swe-coder.ts");
  assert.match(coder, /new KontextRegler\(process\.env\.LUKAS_SWE_KONTEXT === "fest"\)/, "der Coder legt pro Aufgabe einen Regler an");
  assert.match(coder, /verdichteWerkzeugErgebnisse\(convo, true, kontext\.einstellung\)/, "der Coder kuerzt nach der aktuellen Stufe");
  assert.match(coder, /kontext: kontext\.einstellung,/, "der Coder gibt die Stufe an den Modellaufruf");
  assert.match(coder, /kontext: kontext\.bericht\(\)/, "result.json enthaelt Stufe und Anhebungen");
  assert.match(coder, /LUKAS_CONTEXT_OBERGRENZE \?\?= "1600000"/, "Obergrenze des Coders passt zu einem 1-Mio.-Token-Modell");
  const brain = lies("src/lib/lukas-brain.ts");
  assert.match(brain, /const kontext = new KontextRegler\(\)/, "der Chat legt pro Zug einen Regler an");
  assert.match(brain, /if \(opts\.tools === undefined\)\s*\{\s*tools = await ensureResultReader\(tools, blockedTools, convo, allLukasTools, kontext\.einstellung\)/);
  assert.match(brain, /messages: convo,/);
  assert.doesNotMatch(brain, /verdichteWerkzeugErgebnisse\(/, "only the shared client compacts this transcript");
  assert.match(brain, /kontext: kontext\.einstellung,/, "der Chat gibt die Stufe an den Modellaufruf");
  const client = lies("../../lib/lukas-core/src/modell/model-client.ts");
  assert.match(client, /verdichteWerkzeugErgebnisse\(input\.messages, canRetrieve, input\.kontext\), input\.kontext\?\.faktor\)/, "der Kern wendet die Stufe auf jeden Aufruf an");

  console.log("check-kontext-stufe: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
