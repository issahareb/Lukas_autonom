// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Fixed mental depth for benchmark runs (LUKAS_SWE_REASONING_EFFORT). It becomes more expensive if a
 * typo falls silently back to "adaptive" (then a whole run does not run according to protocol), if
 * the fixed level only applies in some rounds, or if the adapter does not pass it on.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const lies = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".denktiefe-check-"));
try {
  const out = join(dir, "d.mjs");
  await build({ entryPoints: ["src/bench/reasoning-effort.ts"], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent" });
  const d = await import(out);

  assert.equal(d.festeDenktiefeAusUmgebung(undefined), undefined, "Without variable adaptive");
  assert.equal(d.festeDenktiefeAusUmgebung("  "), undefined, "leer heisst adaptiv");
  assert.equal(d.festeDenktiefeAusUmgebung("XHigh "), "xhigh", "Gross-/Kleinschreibung egal");
  assert.throws(() => d.festeDenktiefeAusUmgebung("xhihg"), /unbekannt/, "Tippfehler bricht laut ab, statt still adaptiv zu laufen");
  assert.throws(() => d.festeDenktiefeAusUmgebung("max"), /erlaubt: low, medium, high, xhigh/);

  assert.equal(d.denktiefeFuerRunde(undefined, 0, 0), undefined, "adaptive: Initial default of the provider");
  assert.equal(d.denktiefeFuerRunde(undefined, 2, 0), "high", "Adaptive: after two missed rounds high");
  assert.equal(d.denktiefeFuerRunde(undefined, 2, 1), undefined, "Adaptive: not after the turn has been cut off");
  for (const [f, a] of [[0, 0], [5, 0], [5, 3]]) {
    assert.equal(d.denktiefeFuerRunde("xhigh", f, a), "xhigh", `fest gilt in jeder Runde (Fehlrunden ${f}, abgeschnitten ${a})`);
  }

  const coder = lies("src/bench/swe-coder.ts");
  assert.match(coder, /festeDenktiefeAusUmgebung\(process\.env\.LUKAS_SWE_REASONING_EFFORT\)/, "The coder reads the variable");
  assert.match(coder, /const effort = denktiefeFuerRunde\(festeDenktiefe, fehlrunden, abgeschnitten\)/, "jede Runde fragt dieselbe Regel");
  assert.doesNotMatch(coder, /effort: "high" as const/, "No second, deviating rule in the coder");

  const adapter = lies("bench/swe/claw/lukas.py");
  assert.match(adapter, /env\["LUKAS_SWE_REASONING_EFFORT"\] = self\.reasoning_effort/, "The adapter extends --reasoning_effort");
  assert.match(lies("bench/swe/claw/install.sh"), /\("dsh", "lukas"\)/, "The Bench also hands --reasoning_effort to Lukas");
  console.log("check-feste-denktiefe: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
