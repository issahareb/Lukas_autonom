// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Feste Denktiefe fuer Benchmark-Laeufe (LUKAS_SWE_REASONING_EFFORT).
 *
 * Teuer wird es, wenn ein Tippfehler still auf "adaptiv" zurueckfaellt (dann
 * laeuft ein ganzer Lauf nicht nach Protokoll), wenn die feste Stufe nur in
 * manchen Runden gilt, oder wenn der Adapter sie nicht weiterreicht.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const lies = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".denktiefe-check-"));
try {
  const out = join(dir, "d.mjs");
  await build({ entryPoints: ["src/bench/denktiefe.ts"], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent" });
  const d = await import(out);

  assert.equal(d.festeDenktiefeAusUmgebung(undefined), undefined, "ohne Variable adaptiv");
  assert.equal(d.festeDenktiefeAusUmgebung("  "), undefined, "leer heisst adaptiv");
  assert.equal(d.festeDenktiefeAusUmgebung("XHigh "), "xhigh", "Gross-/Kleinschreibung egal");
  assert.throws(() => d.festeDenktiefeAusUmgebung("xhihg"), /unbekannt/, "Tippfehler bricht laut ab, statt still adaptiv zu laufen");
  assert.throws(() => d.festeDenktiefeAusUmgebung("max"), /erlaubt: low, medium, high, xhigh/);

  assert.equal(d.denktiefeFuerRunde(undefined, 0, 0), undefined, "adaptiv: anfangs Voreinstellung des Anbieters");
  assert.equal(d.denktiefeFuerRunde(undefined, 2, 0), "high", "adaptiv: nach zwei Fehlrunden high");
  assert.equal(d.denktiefeFuerRunde(undefined, 2, 1), undefined, "adaptiv: nicht nach abgeschnittenem Zug");
  for (const [f, a] of [[0, 0], [5, 0], [5, 3]]) {
    assert.equal(d.denktiefeFuerRunde("xhigh", f, a), "xhigh", `fest gilt in jeder Runde (Fehlrunden ${f}, abgeschnitten ${a})`);
  }

  const coder = lies("src/bench/swe-coder.ts");
  assert.match(coder, /festeDenktiefeAusUmgebung\(process\.env\.LUKAS_SWE_REASONING_EFFORT\)/, "der Coder liest die Variable");
  assert.match(coder, /const effort = denktiefeFuerRunde\(festeDenktiefe, fehlrunden, abgeschnitten\)/, "jede Runde fragt dieselbe Regel");
  assert.doesNotMatch(coder, /effort: "high" as const/, "keine zweite, abweichende Regel im Coder");

  const adapter = lies("bench/swe/claw/lukas.py");
  assert.match(adapter, /env\["LUKAS_SWE_REASONING_EFFORT"\] = self\.reasoning_effort/, "der Adapter reicht --reasoning_effort weiter");
  assert.match(lies("bench/swe/claw/install.sh"), /\("dsh", "lukas"\)/, "die Bench uebergibt --reasoning_effort auch an Lukas");
  console.log("check-feste-denktiefe: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
