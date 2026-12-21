// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Dynamic context window (lib/lukas-core/src/model/context-level.ts). It becomes more expensive when
 * the window jumps to the maximum with every little thing, when it shrinks back within a task (cache
 * away), when "fixed" but wavers, when a higher level shows less than level 0 or the upper limit of
 * the model tears, and when coders or chat calculate the level but do not give to the model call.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const lies = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".kontextstufe-check-"));
try {
  const mock = join(dir, "attrappe.mjs");
  writeFileSync(mock, `
export const pool = { query: async () => ({ rows: [] }) }; export const db = {}; export default {};
export const logger = { info(){}, warn(){}, error(){}, debug(){}, child() { return logger; } };
`);
  const core = (f) => join(process.cwd(), "../../lib/lukas-core/src/model", f);
  const entry = join(dir, "e.ts");
  writeFileSync(entry, `
export * from "${core("context-tier.ts")}";
export { verdichteWerkzeugErgebnisse, VERDICHTET_MARKE } from "${core("compact.ts")}";
export { passeKontextAn } from "${core("context-window.ts")}";
`);
  const out = join(dir, "k.mjs");
  await build({
    entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
    packages: "external",
    plugins: [{ name: "a", setup(b) { b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({ path: mock })); } }],
  });
  const k = await import(`file://${out}`);

  // ── Regler ───────────────────────────────────────────────────────────
  const r = new k.KontextRegler();
  assert.equal(r.einstellung.stufe, 0, "Each task begins at level 0");
  assert.equal(r.melde("nachgelesen", 3), true, "A signal lifts");
  assert.equal(r.einstellung.stufe, 1);
  assert.equal(r.melde("fehlrunden", 5), false, "not already 2 rounds later again: an outlier does not pay the maximum");
  assert.equal(r.melde("fenster_voll", 3 + k.ABSTAND), true, "after the distance, the next step");
  assert.equal(r.einstellung.stufe, 2);
  assert.equal(r.melde("nachgelesen", 100), false, "Level 2 is the maximum");
  assert.deepEqual(r.bericht().anhebungen.map((a) => a.signal), ["nachgelesen", "fenster_voll"], "The report identifies the reason and round of each increase");
  assert.equal(new k.KontextRegler().einstellung.stufe, 0, "The next task starts small again");
  const fixed = new k.KontextRegler(true);
  for (let i = 0; i < 100; i += 10) fixed.melde("fenster_voll", i);
  assert.equal(fixed.einstellung.stufe, 0, "remains firm at level 0");
  for (let i = 1; i < k.KONTEXT_STUFEN.length; i++) {
    const [a, b] = [k.KONTEXT_STUFEN[i - 1], k.KONTEXT_STUFEN[i]];
    assert.ok(b.faktor > a.faktor && b.geschont > a.geschont && b.abZeichen > a.abZeichen, "Each stage shows more than the previous one, in all three greats.");
  }

  // ── Signale ──────────────────────────────────────────────────────────
  const sig = (o) => k.kontextSignaleDerRunde({ runde: 7, werkzeuge: [], fehlrunden: 0, ...o });
  assert.deepEqual(sig({}), [], "normal round: no signal, costs nothing");
  assert.deepEqual(sig({ werkzeuge: ["bash", "lies_ergebnis"] }), ["nachgelesen"]);
  assert.deepEqual(sig({ fensterVoll: true }), ["fenster_voll"]);
  assert.deepEqual(sig({ fehlrunden: 1 }), [], "A false round is not a pattern yet");
  assert.deepEqual(sig({ fehlrunden: 2 }), ["fehlrunden"]);
  assert.deepEqual(sig({ runde: 40 }), ["lange_arbeit"]);
  assert.deepEqual(sig({ runde: 41 }), [], "Long work comes once, not every round");

  // condensations by level
  const convo = [{ role: "user", content: "Aufgabe" }];
  for (let i = 0; i < 8; i++) {
    convo.push({ role: "assistant", content: null, tool_calls: [{ id: "t" + i, type: "function", function: { name: "bash", arguments: "{}" } }] });
    convo.push({ role: "tool", tool_call_id: "t" + i, content: `Ausgabe ${i} ` + "y".repeat(8000) });
  }
  const truncated = (l) => l.filter((m) => m.role === "tool" && String(m.content).includes(k.VERDICHTET_MARKE)).length;
  const s0 = truncated(k.verdichteWerkzeugErgebnisse(convo, false));
  const s1 = truncated(k.verdichteWerkzeugErgebnisse(convo, false, k.KONTEXT_STUFEN[1]));
  assert.equal(s0, 6, "Level 0: everything except the 2 most recent issues over 4,000 characters is cut off");
  assert.equal(s1, 0, "Level 1: 8,000 characters are below the threshold of the cut, everything remains whole");
  assert.equal(truncated(k.verdichteWerkzeugErgebnisse(convo, false, { geschont: 0, abZeichen: 0 })), 6, "a level can never show less than the basic setting");
  assert.ok(!convo.some((m) => String(m.content).includes(k.VERDICHTET_MARKE)), "the course itself remains complete (after an increase everything comes back)");

  // windows per step, upper boundary
  const history = [{ role: "system", content: "S" }];
  for (let i = 0; i < 30; i++) history.push({ role: "user", content: `F${i} ` + "z".repeat(5000) }, { role: "assistant", content: "A" });
  process.env.LUKAS_CONTEXT_MAX_CHARS = "30000";
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;
  const w1 = k.passeKontextAn(history).weggelassen;
  const w4 = k.passeKontextAn(history, 4).weggelassen;
  assert.ok(w1 > 0, "Cuts level 0 and reports it");
  assert.ok(w4 < w1, "Factor 4 leaves less");
  process.env.LUKAS_CONTEXT_OBERGRENZE = "40000";
  const capped = k.passeKontextAn(history, 4).weggelassen;
  assert.ok(capped > w4 && capped < w1, "the upper limit caps growth without falling below the base limit");
  process.env.LUKAS_CONTEXT_OBERGRENZE = "1000";
  assert.equal(k.passeKontextAn(history, 4).weggelassen, w1, "a too small upper limit never lowers below level 0");
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;

  // ── Verdrahtung ──────────────────────────────────────────────────────
  const coder = lies("src/bench/swe-coder.ts");
  assert.match(coder, /new ContextController\(process\.env\.LUKAS_SWE_KONTEXT === "fest"\)/, "the coder applies a controller per task");
  assert.match(coder, /compactToolResults\(convo, true, kontext\.einstellung\)/, "The coder is tailored to the current level");
  assert.match(coder, /kontext: kontext\.einstellung,/, "the coder gives the stage to the model call");
  assert.match(coder, /kontext: kontext\.bericht\(\)/, "result.json contains level and increases");
  assert.match(coder, /LUKAS_CONTEXT_OBERGRENZE \?\?= "1600000"/, "Cut-off of the coder fits a 1-million token model");
  const brain = lies("src/lib/lukas-brain.ts");
  assert.match(brain, /const context = new ContextController\(\)/, "The chat sets up a controller per move");
  assert.match(brain, /if \(opts\.tools === undefined\)\s*\{\s*tools = await ensureResultReader\(tools, blockedTools, convo, allLukasTools, context\.einstellung\)/);
  assert.match(brain, /messages: convo,/);
  assert.doesNotMatch(brain, /compactToolResults\(/, "only the shared client compacts this transcript");
  assert.match(brain, /kontext: context\.einstellung,/, "The chat gives the level to the model call");
  const client = lies("../../lib/lukas-core/src/model/model-client.ts");
  assert.match(client, /const compacted = compactToolResults\(input\.messages, canRetrieve, input\.kontext\);[\s\S]*const matched = fitContextWithStats\(compacted, input\.kontext\?\.faktor\)/, "both shaping stages apply the selected level in order");

  console.log("Check-Context Level: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
