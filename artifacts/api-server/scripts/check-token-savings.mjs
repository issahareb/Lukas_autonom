// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Token savings, second stage: - Read cache: not retrieve same reading in 5 minutes; error never;
 * effect emptying the cache - result by reference: shortened results remain readable, without new
 * retrieval - Deterministic preliminary check: without work document no paid test call - Adaptive
 * depth of thought: only raise, never lower; only for reasoning models
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".tokensparen-check-"));
const mock = join(dir, "attrappe.mjs");
writeFileSync(mock, `
export const pool = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };
export const db = {}; export default {}; export const openai = {};
export const dailyCostsTable = {}; export const goalsTable = {}; export const diaryTable = {}; export const approvals = {}; export const episodesTable = {};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
`);
const entry = join(dir, "e.ts");
const src = (f) => join(process.cwd(), "src/lib", f);
writeFileSync(entry, `
export * from "${src("read-cache.ts")}";
export * from "${src("ai/result-store.ts")}";
export { verdichteWerkzeugErgebnisse } from "${src("ai/compact.ts")}";
export { vorpruefung, addReviewStep } from "${src("autonomy-review.ts")}";
export { reasoningEffort } from "${src("ai/model-client.ts")}";
`);
const out = join(dir, "t.mjs");
await build({
  entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
  packages: "external",
  plugins: [{ name: "a", setup(b) {
    b.onResolve({ filter: /^@workspace\/lukas-core\/(usage\/goal-budget|agent\/(strict-json|knowledge-privacy))$/ },
      ({path}) => ({path:join(process.cwd(), "../../lib/lukas-core/src",path.slice("@workspace/lukas-core/".length)+".ts")}));
    b.onResolve({ filter: /^@workspace\/lukas-core\/agent\/review-verdict$/ },
      () => ({ path: join(process.cwd(), "../../lib/lukas-core/src/agent/review-verdict.ts") }));
    b.onResolve({ filter: /^@workspace\/lukas-core\/usage\/spend-policy$/ },
      () => ({ path: join(process.cwd(), "../../lib/lukas-core/src/usage/spend-policy.ts") }));
    b.onResolve({ filter: /^@workspace\/lukas-core\/agent\/action-ledger$/ },
      () => ({ path: join(process.cwd(), "../../lib/lukas-core/src/agent/action-ledger.ts") }));
    b.onResolve({ filter: /^@workspace\/integrations-openai-ai\/fetch$/ },
      () => ({ path: new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname }));
    b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({ path: mock }));
  } }],
});
const m = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, ok) => { if (!ok) { console.error(`FEHLER: ${was}`); errorValue++; } };

// Read cache
await m.mitErgebnisAblage(async () => {
  const t0 = 1_000_000;
  m.leseCacheLeeren();
  m.leseCacheMerke("fetch_url", { url: "https://a.example", offset: 0 }, "Seite A", t0);
  check("same input, different key order: hits", m.leseCacheHole("fetch_url", { offset: 0, url: "https://a.example" }, t0 + 1000) === "Seite A");
  check("Other input: no hit", m.leseCacheHole("fetch_url", { url: "https://b.example" }, t0) === undefined);
  check("Expired after 5 minutes", m.leseCacheHole("fetch_url", { url: "https://a.example", offset: 0 }, t0 + 5 * 60_000 + 1) === undefined);
  m.leseCacheMerke("fetch_url", { url: "https://c.example" }, "Fehler: 503", t0);
  check("Mistakes are never noticed", m.leseCacheHole("fetch_url", { url: "https://c.example" }, t0) === undefined);
  m.leseCacheMerke("query_memory", { q: "x" }, "Erinnerung", t0);
  check("Memory is not cachebar (changed by Luke himself)", m.leseCacheHole("query_memory", { q: "x" }, t0) === undefined);
  check("email_read is not cachebar", !m.istCachebar("email_read") && !m.istCachebar("execute_command"));
  m.leseCacheMerke("github_read_path", { path: "README.md" }, "# Alt", t0);
  m.leseCacheLeeren();
  check("Then, the emptiness of everything is rejected.", m.leseCacheHole("github_read_path", { path: "README.md" }, t0) === undefined);
  for (let i = 0; i < 250; i++) m.leseCacheMerke("web_search", { q: String(i) }, "r" + i, t0);
  check("Not more than 200 entries", m.leseCacheStand().eintraege === 200);
  check("Oldest fly out first", m.leseCacheHole("web_search", { q: "0" }, t0) === undefined && m.leseCacheHole("web_search", { q: "249" }, t0) === "r249");
  await m.mitErgebnisAblage(async () => {
    check("No reading from the higher order", m.leseCacheHole("web_search", { q: "249" }, t0) === undefined);
    m.leseCacheMerke("web_search", { q: "249" }, "child", t0);
  });
  check("Child order does not change parental data", m.leseCacheHole("web_search", { q: "249" }, t0) === "r249");
});
m.leseCacheMerke("web_search", { q: "no-scope" }, "forbidden");
check("No global reading cache", m.leseCacheStand().eintraege === 0);


// Result by reference
{
  await m.mitErgebnisAblage(async () => {
    const lang = "A".repeat(1200) + "MITTE-" + "B".repeat(6000) + "Z".repeat(400);
    const convo = [
      { role: "user", content: "x" },
      { role: "tool", tool_call_id: "1", content: lang },
      { role: "tool", tool_call_id: "2", content: "kurz" },
      { role: "tool", tool_call_id: "3", content: "kurz" },
    ];
    const v = m.verdichteWerkzeugErgebnisse(convo);
    const text = v[1].content;
    const ref = /lies_ergebnis\(\{ref:"(e[0-9a-f]{32})", offset:1200\}\)/.exec(text)?.[1];
    check("Cut-off note calls reference and offset", Boolean(ref));
    check("Original remains complete", convo[1].content === lang);
    const part = m.liesAusschnitt(ref, 1200, 10);
    check("Cutout is at least 200 characters and starts in the middle", /^\[e[0-9a-f]{32} Zeichen 1200–1400 von 7606; weiter mit offset 1400\]\nMITTE-/.test(part));
    check("End reported", /; Ende\]/.test(m.liesAusschnitt(ref, 7500, 4000)));
    const v2 = m.verdichteWerkzeugErgebnisse(convo);
    check("equal reduction gives equal reference (stable prefix)", v2[1].content === text);
    check("Unknown reference says what to do", /nicht \(mehr\) da/.test(m.liesAusschnitt("e0000000000", 0, 100)));
    check("Expired reference is gone", /nicht \(mehr\) da/.test(m.liesAusschnitt(ref, 0, 100, Date.now() + 31 * 60_000)));
    const restricted = m.verdichteWerkzeugErgebnisse(convo, false);
    check("No inadmissible tool in the reduction notice", !restricted[1].content.includes("lies_ergebnis"));
    await m.mitErgebnisAblage(async () => {
      check("Child order must not read from parental shelves", /nicht \(mehr\) da/.test(m.liesAusschnitt(ref, 0, 300)));
      check("identical texts receive their own references", m.legeAb(lang) !== ref);
    });
    check("External shelf is retained", m.liesAusschnitt(ref, 1200, 10).includes("MITTE-"));
  });
  const refs = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await Promise.all([0,1].map(i => m.mitErgebnisAblage(async () => {
    refs[i] = m.legeAb("fixture-" + i);
    if (refs[0] && refs[1]) release();
    await gate;
    check("own parallel order readable", m.liesAusschnitt(refs[i], 0, 200).includes("fixture-" + i));
    check("Other parallel order blocked", !m.liesAusschnitt(refs[1-i], 0, 200).includes("fixture-"));
  })));
  let late;
  let wake;
  const closed = new Promise(resolve => { wake = resolve; });
  try {
    await m.mitErgebnisAblage(async () => {
      const key = m.legeAb("fixture-aborted");
      m.leseCacheMerke("web_search", { q: "fixture" }, "fixture-aborted");
      late = closed.then(() => {
        check("Abortion also clears for late recalls", !m.liesAusschnitt(key, 0, 200).includes("fixture-aborted"));
        check("No new storage after termination", m.legeAb("late") === undefined);
        check("No reading after termination", !m.leseCacheHole("web_search", { q: "fixture" }));
        m.leseCacheMerke("web_search", { q: "late" }, "fixture");
        check("No cache writing after termination", m.leseCacheStand().eintraege === 0);
      });
      throw new Error("controlled abort");
    });
  } catch (error) {
    if (error.message !== "controlled abort") throw error;
  }
  wake();
  await late;
  check("No deposition without order", m.legeAb("test") === undefined);
  check("Unreadable after completion", !m.liesAusschnitt(refs[0], 0, 200).includes("fixture-"));
}

// Preliminary deterministic examination — — — —
{
  check("only feelings/diary: rejected without model", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "write_diary", ok: true }]))?.pass === false);
  check("empty document: rejected", m.vorpruefung("[]")?.reviewer === "deterministisch");
  const allBroken = m.vorpruefung(JSON.stringify([{ tool: "fetch_url", ok: false }, { tool: "execute_command", ok: false }]));
  check("all work steps failed: rejected with number", allBroken?.pass === false && /alle 2 Arbeitsschritte/.test(allBroken.hinweis));
  check("a successful work step: the model judges", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "github_read_path", ok: true }])) === null);
  check("broken proof: the model judges (no false rejection)", m.vorpruefung("{kaputt") === null);
  const steps = [];
  for (let i=0;i<60;i++) m.addReviewStep(steps,{tool:"feel",ok:true});
  m.addReviewStep(steps,{tool:"read_file",ok:true,arguments:"private fixture",result:"private text"});
  check("late completed work survives the evidence limit",steps.length===60 && m.vorpruefung(JSON.stringify(steps))===null);
  for (let i=0;i<65;i++) m.addReviewStep(steps,{tool:"write_file",ok:false});
  check("later failures cannot erase the only successful work step",steps.length===60 && steps[0].tool==="read_file" && steps.at(-1).ok===false && !JSON.stringify(steps).includes("private"));
  m.addReviewStep(steps,{tool:"write_file",ok:true});
  check("newest successful work can replace an old one",steps.length===60 && steps.at(-1).ok && steps.every(x=>x.tool==="write_file"));
  const g = m.vorpruefung("[]");
  check("Rejection without model has zero tokens", g.reason === "unsupported" && g.tokens === 0 && g.routine.length >= 2);
}

// Adaptive depth of thought
{
  const r = (model, profile) => ({ model, profile, provider: "openai" });
  check("Standard remains without raising", m.reasoningEffort(r("gpt-5.5", "general")) === "low" && m.reasoningEffort(r("gpt-5.5", "code")) === "medium");
  check("Raising to high works", m.reasoningEffort(r("gpt-5.5", "general"), "high") === "high");
  check("Raise never lowers", m.reasoningEffort(r("gpt-5.5", "code"), "low") === "medium");
  check("xhigh becomes high on the OpenAI path (highest level there)", m.reasoningEffort(r("gpt-5.5", "general"), "xhigh") === "high");
  check("Non-Reasoning Models Never Get Effort", m.reasoningEffort(r("gpt-4.1", "general"), "high") === undefined);
}

if (errorValue) process.exit(1);
console.log("OK — Token Savings: Read cache (TTL, error never, effect emptied), result by reference, deterministic preliminary check, depth of thought raised only after missed rounds.");
