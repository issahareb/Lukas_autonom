// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* The controller should raise the tier only after a signal and keep it stable
 * for the task. Exercise caps, fixed mode, compaction and both model routes. */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const readSource = (p) => readFileSync(join(process.cwd(), p), "utf8");
const dir = mkdtempSync(join(process.cwd(), ".context-tier-check-"));
try {
  const mock = join(dir, "stub.mjs");
  writeFileSync(
    mock,
    `
export const pool = { query: async () => ({ rows: [] }) }; export const db = {}; export default {};
export const logger = { info(){}, warn(){}, error(){}, debug(){}, child() { return logger; } };
`,
  );
  const core = (f) => join(process.cwd(), "../../lib/lukas-core/src/model", f);
  const entry = join(dir, "e.ts");
  writeFileSync(
    entry,
    `
export * from "${core("context-tier.ts")}";
export { compactToolResults, COMPACTED_MARKER } from "${core("compact.ts")}";
export { fitContextWithStats } from "${core("context-window.ts")}";
`,
  );
  const out = join(dir, "k.mjs");
  await build({
    entryPoints: [entry],
    outfile: out,
    bundle: true,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    packages: "external",
    plugins: [
      {
        name: "a",
        setup(b) {
          b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({
            path: mock,
          }));
        },
      },
    ],
  });
  const k = await import(`file://${out}`);

  // Tier controller
  const r = new k.ContextController();
  assert.equal(r.tier, 0, "Every task starts at tier 0");
  assert.equal(
    r.raiseTier("nachgelesen", 3),
    true,
    "A qualifying signal raises the tier",
  );
  assert.equal(r.tier, 1);
  assert.equal(
    r.raiseTier("fehlrunden", 5),
    false,
    "A second signal after two rounds cannot trigger another increase",
  );
  assert.equal(
    r.raiseTier("fenster_voll", 3 + k.DISTANCE),
    true,
    "A signal at the minimum interval can raise the tier",
  );
  assert.equal(r.tier, 2);
  assert.equal(r.raiseTier("nachgelesen", 100), false, "Tier 2 is the maximum");
  assert.deepEqual(
    r.report().anhebungen.map((a) => a.signal),
    ["nachgelesen", "fenster_voll"],
    "The report identifies the reason and round of each increase",
  );
  assert.equal(
    new k.ContextController().tier,
    0,
    "The next task starts small again",
  );
  const fixed = new k.ContextController(true);
  for (let i = 0; i < 100; i += 10) fixed.raiseTier("fenster_voll", i);
  assert.equal(fixed.tier, 0, "Fixed mode stays at tier 0");
  for (let i = 1; i < k.CONTEXT_STAGES.length; i++) {
    const [a, b] = [k.CONTEXT_STAGES[i - 1], k.CONTEXT_STAGES[i]];
    assert.ok(
      b.faktor > a.faktor &&
        b.geschont > a.geschont &&
        b.abZeichen > a.abZeichen,
      "Each tier increases the window, retained results and compaction threshold",
    );
  }

  // Context signals
  const sig = (o) =>
    k.roundContextSignals({ round: 7, tools: [], failedRounds: 0, ...o });
  assert.deepEqual(sig({}), [], "An ordinary round sends no signal");
  assert.deepEqual(sig({ tools: ["bash", "lies_ergebnis"] }), ["nachgelesen"]);
  assert.deepEqual(sig({ windowFull: true }), ["fenster_voll"]);
  assert.deepEqual(
    sig({ failedRounds: 1 }),
    [],
    "A single failure does not establish a pattern",
  );
  assert.deepEqual(sig({ failedRounds: 2 }), ["fehlrunden"]);
  assert.deepEqual(sig({ round: 40 }), ["lange_arbeit"]);
  assert.deepEqual(
    sig({ round: 41 }),
    [],
    "The next round does not repeat the milestone signal",
  );

  // Compaction by tier
  const convo = [{ role: "user", content: "Task" }];
  for (let i = 0; i < 8; i++) {
    convo.push({
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "t" + i,
          type: "function",
          function: { name: "bash", arguments: "{}" },
        },
      ],
    });
    convo.push({
      role: "tool",
      tool_call_id: "t" + i,
      content: `Output ${i} ` + "y".repeat(8000),
    });
  }
  const truncated = (l) =>
    l.filter(
      (m) =>
        m.role === "tool" && String(m.content).includes(k.COMPACTED_MARKER),
    ).length;
  const s0 = truncated(k.compactToolResults(convo, false));
  const s1 = truncated(k.compactToolResults(convo, false, k.CONTEXT_STAGES[1]));
  assert.equal(
    s0,
    6,
    "Tier 0 compacts all but the last two large tool results",
  );
  assert.equal(
    s1,
    0,
    "Tier 1 keeps all eight results below the larger threshold intact",
  );
  assert.equal(
    truncated(
      k.compactToolResults(convo, false, { geschont: 0, abZeichen: 0 }),
    ),
    6,
    "Custom settings never reduce retention below the baseline",
  );
  assert.ok(
    !convo.some((m) => String(m.content).includes(k.COMPACTED_MARKER)),
    "The original transcript remains intact for a later tier increase",
  );

  // Window limits and cap
  const history = [{ role: "system", content: "S" }];
  for (let i = 0; i < 30; i++)
    history.push(
      { role: "user", content: `F${i} ` + "z".repeat(5000) },
      { role: "assistant", content: "A" },
    );
  process.env.LUKAS_CONTEXT_MAX_CHARS = "30000";
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;
  const w1 = k.fitContextWithStats(history).weggelassen;
  const w4 = k.fitContextWithStats(history, 4).weggelassen;
  assert.ok(w1 > 0, "Tier 0 reports omitted messages");
  assert.ok(w4 < w1, "A fourfold window omits fewer messages");
  process.env.LUKAS_CONTEXT_OBERGRENZE = "40000";
  const capped = k.fitContextWithStats(history, 4).weggelassen;
  assert.ok(
    capped > w4 && capped < w1,
    "the upper limit caps growth without falling below the base limit",
  );
  process.env.LUKAS_CONTEXT_OBERGRENZE = "1000";
  assert.equal(
    k.fitContextWithStats(history, 4).weggelassen,
    w1,
    "A cap below the baseline preserves the baseline window",
  );
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_OBERGRENZE;

  // Call sites
  const coder = readSource("src/bench/swe-coder.ts");
  assert.match(
    coder,
    /new ContextController\(process\.env\.LUKAS_SWE_KONTEXT === "fest"\)/,
    "Each coding task gets a separate controller",
  );
  assert.match(
    coder,
    /compactToolResults\(convo, true, context\.setting\)/,
    "The coding agent compacts results using the active tier",
  );
  assert.match(
    coder,
    /kontext: context\.setting,/,
    "The coding agent forwards the tier to the model client",
  );
  assert.match(
    coder,
    /kontext: context\.report\(\)/,
    "result.json records the tier and increases",
  );
  assert.match(
    coder,
    /LUKAS_CONTEXT_OBERGRENZE \?\?= "1600000"/,
    "The default coding cap is 1.6 million characters",
  );
  const brain = readSource("src/lib/lukas-brain.ts");
  assert.match(
    brain,
    /const context = new ContextController\(\)/,
    "Each chat turn starts a new controller",
  );
  assert.match(
    brain,
    /if \(opts\.tools === undefined\)\s*\{\s*tools = await ensureResultReader\(tools, blockedTools, convo, allLukasTools, context\.setting\)/,
  );
  assert.match(brain, /messages: convo,/);
  assert.doesNotMatch(
    brain,
    /compactToolResults\(/,
    "only the shared client compacts this transcript",
  );
  assert.match(
    brain,
    /kontext: context\.setting,/,
    "Chat forwards the tier to the model client",
  );
  const client = readSource("../../lib/lukas-core/src/model/model-client.ts");
  assert.match(
    client,
    /const compacted = compactToolResults\(input\.messages, canRetrieve, input\.kontext, batch, handoff\);[\s\S]*const matched = fitContextWithStats\(compacted, input\.kontext\?\.faktor, waiting, route\.provider==="openai"\)/,
    "both shaping stages apply the selected level in order",
  );

  console.log("PASS context tiers");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
