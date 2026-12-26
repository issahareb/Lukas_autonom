// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the cost limit per day — and most importantly, it brakes the right thing. There was only one
 * budget per train so far. A train can be disciplined and still run forty-eight times a day; the
 * bill comes from the sum. Three things, and the third is what usually fails: 1 it counts over
 * restarts (database instead of memory); 2 it brakes autonomous runs. It does NOT slow down Anna's
 * own requests, and not the local model. A border that locks out the owner or prevents free work is
 * shut down at the first anger — and then there's no more.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".budget-check-"));
const out = join(dir, "budget.mjs");
const mock = join(dir, "db.mjs");

writeFileSync(
  mock,
  `globalThis.__zeilen = [];
const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const dailyCostsTable = t("tageskosten");
export const eq = (f, w) => (z) => z[f] === w;
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const sql = (teile, ...werte) => ({ __sql: true, teile, werte });
export const db = {
  select: () => ({ from: () => ({ where: (b) => Promise.resolve(globalThis.__zeilen.filter(b ?? (() => true))) }) }),
  insert: () => ({
    values: (v) => ({
      onConflictDoUpdate: async ({ set }) => {
        const vorhanden = globalThis.__zeilen.find(
          (z) => z.tag === v.tag && z.provider === v.provider && z.model === v.model && z.quelle === v.quelle,
        );
        if (!vorhanden) { globalThis.__zeilen.push({ ...v }); return; }
        // Aufaddieren wie im echten SQL.
        vorhanden.aufrufe += 1;
        vorhanden.rein += v.rein;
        vorhanden.raus += v.raus;
        vorhanden.ausCache += v.ausCache ?? 0;
        vorhanden.inCache += v.inCache ?? 0;
      },
    }),
  }),
};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };`,
);

await build({
  entryPoints: ["src/lib/daily-budget.ts"],
  bundle: true, format: "esm", platform: "node", outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [{ name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } }],
  logLevel: "silent",
});

const { verbucheTag: recordTag, tagesstand: dailyTotal, budgetTor, budgetHinweis: budgetHint, noteUnmeasuredUsage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => { if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; } };

// 1. Counting and summing
globalThis.__zeilen = [];
await recordTag({ provider: "openai", model: "gpt-5.6", rein: 1000, raus: 200 });
await recordTag({ provider: "openai", model: "gpt-5.6", rein: 500, raus: 100 });
await recordTag({ provider: "anthropic", model: "claude", rein: 300, raus: 50 });
{
  const s = await dailyTotal();
  check("Tokens are added up", s.tokens === 1000 + 200 + 500 + 100 + 300 + 50);
  check("Calls as well", s.aufrufe === 3);
  check("and separately per model", s.jeModell.length === 2);
  check("The most expensive model is on top", s.jeModell[0].model === "gpt-5.6");
}

// A model used in different areas has separate ledger rows, one budget total.
await recordTag({ provider: "openai", model: "gpt-5.6", quelle: "chat", rein: 10, raus: 2 });
await recordTag({ provider: "openai", model: "gpt-5.6", quelle: "autonomie", rein: 20, raus: 4 });
check("Areas remain separate", globalThis.__zeilen.filter(z => z.model === "gpt-5.6").length === 3);
check("Budget combines the same model across areas", (await dailyTotal()).jeModell.filter(z => z.model === "gpt-5.6").length === 1);
check("Budget sum includes all areas", (await dailyTotal()).tokens === 2186);

// Strategy skills gemstone — concept structure
{
  const beforeValue = (await dailyTotal()).tokens;
  await recordTag({ provider: "local", model: "lokal", rein: 999999, raus: 999999 });
  check("The local model does not count on the budget", (await dailyTotal()).tokens === beforeValue);
}

{
  const before = (await dailyTotal()).tokens;
  await recordTag({ provider: "anthropic", model: "cache", rein: 10, raus: 20, ausCache: 100, inCache: 200 });
  check("Cachetokens count exactly once", (await dailyTotal()).tokens === before + 330);
}
{
  process.env.LUKAS_LOCAL_BILLABLE = "true";
  const before = (await dailyTotal()).tokens;
  await recordTag({ provider: "local", model: "hosted", rein: 25, raus: 5 });
  check("The cost-based compatible provider is recorded", (await dailyTotal()).tokens === before + 30);
  delete process.env.LUKAS_LOCAL_BILLABLE;
}
// Checks
process.env.LUKAS_TAGESBUDGET_WARNUNG = "1000";
delete process.env.LUKAS_TAGESBUDGET_STOPP;
{
  const s = await dailyTotal();
  check("The warning threshold shall be:", s.ueberWarnung === true);
  check("Default stop protects autonomous work", s.stopp === 2_000_000 && !s.ueberStopp);
  process.env.LUKAS_TAGESBUDGET_STOPP="  ";
  check("Empty configuration preserves the guard", (await dailyTotal()).stopp === 2_000_000);
  delete process.env.LUKAS_TAGESBUDGET_STOPP;
  const tor = await budgetTor({ istBetreiber: false });
  check("And the warning alone does not slow down anything", tor.weiter === true);
  check("The message lands in the prompt", /HEUTIGER VERBRAUCH/.test(await budgetHint()));
}

process.env.LUKAS_TAGESBUDGET_STOPP = "1000";
{
  check("with set stop, the autonomous barrel is braked", (await budgetTor({ istBetreiber: false })).weiter === false);
  /*
   * The most important line: Anna is NOT locked out. A border that hits the owner is switched off at
   * the first trouble — and then there is no more.
   */
  check("Anna's own request continues", (await budgetTor({ istBetreiber: true })).weiter === true);
  check("and the message indicates the number and limit", /1\.000|1000/.test((await budgetTor({ istBetreiber: false })).grund ?? ""));
}

process.env.LUKAS_TAGESBUDGET_STOPP = "99999999";
check("Far below the limit, everything is normal", (await budgetTor({ istBetreiber: false })).weiter === true);
delete process.env.LUKAS_TAGESBUDGET_STOPP;
delete process.env.LUKAS_TAGESBUDGET_WARNUNG;

// Skills Strategy Gemstone — Concept wafer – ÷ • Protein
{
  const brokenValue = { get: () => { throw new Error("DB weg"); } };
  globalThis.__zeilen = new Proxy([], brokenValue);
  let thrown = false;
  try { await dailyTotal(); } catch { thrown = true; }
  globalThis.__zeilen = [];
  check("A broken database does not tip the budget check", !thrown);
}

// A configured limit is meaningful only if we can check the ledger.
{
  const rows = globalThis.__zeilen;
  const broken = new Proxy([], {get: () => { throw Error("offline fixture"); }});
  globalThis.__zeilen = broken;
  process.env.LUKAS_TAGESBUDGET_STOPP = "5000";
  const locked = await budgetTor();
  check("unavailable ledger pauses unattended work", !locked.weiter && locked.stand.problem === "read");
  check("owner exception remains explicit", (await budgetTor({ istBetreiber:true })).weiter);
  check("missing ledger is not reported as zero", (await budgetHint()).includes("nicht zuverlässig"));
  process.env.LUKAS_TAGESBUDGET_STOPP = "0";
  check("disabled limit stays disabled", (await budgetTor()).weiter);
  globalThis.__zeilen = rows;
  for (const limit of ["invalid","NaN","-1","1.25","Infinity","0e0","0x0","-0"]) {
    process.env.LUKAS_TAGESBUDGET_STOPP = limit;
    const invalid = await budgetTor();
    check("invalid limit does not silently disable the stop", !invalid.weiter && invalid.stand.problem === "invalid-limit");
  }
  process.env.LUKAS_TAGESBUDGET_STOPP = "5000";
  check("temporary read failure can recover", (await budgetTor()).weiter);
  globalThis.__zeilen = broken;
  await recordTag({provider:"local",model:"offline",rein:10,raus:1});
  globalThis.__zeilen = rows;
  noteUnmeasuredUsage("local");
  check("unbilled local inference does not create a missing receipt", (await budgetTor()).weiter);
  process.env.LUKAS_LOCAL_BILLABLE = "true";
  noteUnmeasuredUsage("local");
  const missing = await budgetTor();
  check("an unmeasured response from a paid proxy prevents fresh autonomous work",
    !missing.weiter && missing.stand.problem === "invalid-usage");
  check("a gap leaves operator override explicit", (await budgetTor({ istBetreiber:true })).weiter);
  delete process.env.LUKAS_LOCAL_BILLABLE;
  const before = globalThis.__zeilen.length;
  await recordTag({provider:"openai",model:"fixture",rein:-10,raus:1});
  check("invalid counters cannot reduce a total", globalThis.__zeilen.length===before);
  globalThis.__zeilen = broken;
  await recordTag({provider:"openai",model:"fixture",rein:10,raus:1});
  globalThis.__zeilen = rows;
  const missed = await budgetTor();
  check("a later read cannot repair a lost booking", !missed.weiter && missed.stand.problem === "write");
  delete process.env.LUKAS_TAGESBUDGET_STOPP;
}

if (errorValue > 0) process.exit(1);
console.log("OK — daily budget: counts over restarts, brakes autonomous runs, not Anna and not the local model.");
