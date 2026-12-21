// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Reject misspellings before a paid run and check that every turn uses the configured effort.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const readSource = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".effort-check-"));
try {
  const out = join(dir, "d.mjs");
  await build({ entryPoints: ["src/bench/reasoning-effort.ts"], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent" });
  const d = await import(out);

  assert.equal(d.parseReasoningEffort(undefined), undefined, "A missing setting enables adaptive effort");
  assert.equal(d.parseReasoningEffort("  "), undefined, "Whitespace enables adaptive effort");
  assert.equal(d.parseReasoningEffort("XHigh "), "xhigh", "The setting ignores case");
  assert.throws(() => d.parseReasoningEffort("xhihg"), /is unknown/, "A typo fails before starting a run");
  assert.throws(() => d.parseReasoningEffort("max"), /Allowed values are low, medium, high, xhigh/);

  assert.equal(d.reasoningEffortForRound(undefined, 0, 0), undefined, "Use the provider default initially");
  assert.equal(d.reasoningEffortForRound(undefined, 2, 0), "high", "Raise effort after two failed rounds");
  assert.equal(d.reasoningEffortForRound(undefined, 2, 1), undefined, "Skip escalation after truncation");
  for (const [f, a] of [[0, 0], [5, 0], [5, 3]]) {
    assert.equal(d.reasoningEffortForRound("xhigh", f, a), "xhigh", `Fixed effort persists across ${f} failed and ${a} truncated rounds`);
  }

  const coder = readSource("src/bench/swe-coder.ts");
  assert.match(coder, /parseReasoningEffort\(process\.env\.LUKAS_SWE_REASONING_EFFORT\)/, "The coder reads the variable");
  assert.match(coder, /const effort = reasoningEffortForRound\(fixedEffort, failedRounds, truncatedTurns\)/, "Each turn uses the same effort policy");
  assert.doesNotMatch(coder, /effort: "high" as const/, "No second, deviating rule in the coder");

  const adapter = readSource("bench/swe/claw/lukas.py");
  assert.match(adapter, /env\["LUKAS_SWE_REASONING_EFFORT"\] = self\.reasoning_effort/, "The adapter extends --reasoning_effort");
  assert.match(readSource("bench/swe/claw/install.sh"), /\("dsh", "lukas"\)/, "The Bench also hands --reasoning_effort to Lukas");
  console.log("check-fixed-reasoning-effort: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
