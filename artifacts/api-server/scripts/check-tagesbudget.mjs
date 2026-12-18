// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Prueft die Kostengrenze pro Tag — und vor allem, dass sie das Richtige
 * bremst.
 *
 * Es gab bisher nur ein Budget pro ZUG. Ein Zug kann diszipliniert sein und
 * trotzdem achtundvierzig Mal am Tag laufen; die Rechnung entsteht aus der
 * Summe. Bemerkt haette man das erst auf der Abrechnung.
 *
 * Drei Dinge, und das dritte ist das, woran so etwas meistens scheitert:
 *  1. Es zaehlt ueber Neustarts hinweg (Datenbank statt Arbeitsspeicher).
 *  2. Es bremst autonome Laeufe.
 *  3. Es bremst NICHT Annas eigene Anfragen und nicht das lokale Modell.
 *     Eine Grenze, die den Besitzer aussperrt oder kostenlose Arbeit
 *     verhindert, wird beim ersten Aerger abgeschaltet — und dann gibt es
 *     gar keine mehr.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".budget-check-"));
const out = join(dir, "budget.mjs");
const attrappe = join(dir, "db.mjs");

writeFileSync(
  attrappe,
  `globalThis.__zeilen = [];
const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const tageskostenTable = t("tageskosten");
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
  entryPoints: ["src/lib/tagesbudget.ts"],
  bundle: true, format: "esm", platform: "node", outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [{ name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } }],
  logLevel: "silent",
});

const { verbucheTag, tagesstand, budgetTor, budgetHinweis, noteUnmeasuredUsage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => { if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; } };

// ── 1. Zählen und Aufaddieren ────────────────────────────────────────────
globalThis.__zeilen = [];
await verbucheTag({ provider: "openai", model: "gpt-5.6", rein: 1000, raus: 200 });
await verbucheTag({ provider: "openai", model: "gpt-5.6", rein: 500, raus: 100 });
await verbucheTag({ provider: "anthropic", model: "claude", rein: 300, raus: 50 });
{
  const s = await tagesstand();
  pruefe("Tokens werden aufaddiert", s.tokens === 1000 + 200 + 500 + 100 + 300 + 50);
  pruefe("Aufrufe ebenso", s.aufrufe === 3);
  pruefe("und je Modell getrennt", s.jeModell.length === 2);
  pruefe("das teuerste Modell steht oben", s.jeModell[0].model === "gpt-5.6");
}

// A model used in different areas has separate ledger rows, one budget total.
await verbucheTag({ provider: "openai", model: "gpt-5.6", quelle: "chat", rein: 10, raus: 2 });
await verbucheTag({ provider: "openai", model: "gpt-5.6", quelle: "autonomie", rein: 20, raus: 4 });
pruefe("Bereiche bleiben getrennt", globalThis.__zeilen.filter(z => z.model === "gpt-5.6").length === 3);
pruefe("Budget fasst dasselbe Modell über Bereiche zusammen", (await tagesstand()).jeModell.filter(z => z.model === "gpt-5.6").length === 1);
pruefe("Budgetsumme enthält alle Bereiche", (await tagesstand()).tokens === 2186);

// ── 2. Kostenlose Arbeit zählt NICHT ─────────────────────────────────────
{
  const vorher = (await tagesstand()).tokens;
  await verbucheTag({ provider: "local", model: "lokal", rein: 999999, raus: 999999 });
  pruefe("das lokale Modell zählt nicht aufs Budget", (await tagesstand()).tokens === vorher);
}

{
  const before = (await tagesstand()).tokens;
  await verbucheTag({ provider: "anthropic", model: "cache", rein: 10, raus: 20, ausCache: 100, inCache: 200 });
  pruefe("Cachetokens zaehlen genau einmal", (await tagesstand()).tokens === before + 330);
}
{
  process.env.LUKAS_LOCAL_BILLABLE = "true";
  const before = (await tagesstand()).tokens;
  await verbucheTag({ provider: "local", model: "hosted", rein: 25, raus: 5 });
  pruefe("Kostenpflichtiger kompatibler Anbieter wird erfasst", (await tagesstand()).tokens === before + 30);
  delete process.env.LUKAS_LOCAL_BILLABLE;
}
// ── 3. Die Schwellen ─────────────────────────────────────────────────────
process.env.LUKAS_TAGESBUDGET_WARNUNG = "1000";
delete process.env.LUKAS_TAGESBUDGET_STOPP;
{
  const s = await tagesstand();
  pruefe("die Warnschwelle greift", s.ueberWarnung === true);
  pruefe("ohne gesetzten Stopp gibt es keinen", s.ueberStopp === false);
  const tor = await budgetTor({ istBetreiber: false });
  pruefe("und die Warnung allein bremst nichts", tor.weiter === true);
  pruefe("der Hinweis landet im Prompt", /HEUTIGER VERBRAUCH/.test(await budgetHinweis()));
}

process.env.LUKAS_TAGESBUDGET_STOPP = "1000";
{
  pruefe("mit gesetztem Stopp wird der autonome Lauf gebremst", (await budgetTor({ istBetreiber: false })).weiter === false);
  /*
   * Die wichtigste Zeile: Anna wird NICHT ausgesperrt. Eine Grenze, die den
   * Besitzer trifft, wird beim ersten Ärger abgeschaltet — und dann gibt es
   * gar keine mehr.
   */
  pruefe("Annas eigene Anfrage läuft weiter", (await budgetTor({ istBetreiber: true })).weiter === true);
  pruefe("und die Meldung nennt Zahl und Grenze", /1\.000|1000/.test((await budgetTor({ istBetreiber: false })).grund ?? ""));
}

process.env.LUKAS_TAGESBUDGET_STOPP = "99999999";
pruefe("weit unter der Grenze läuft alles normal", (await budgetTor({ istBetreiber: false })).weiter === true);
delete process.env.LUKAS_TAGESBUDGET_STOPP;
delete process.env.LUKAS_TAGESBUDGET_WARNUNG;

// ── 4. Ohne Datenbank kein Absturz ───────────────────────────────────────
{
  const kaputt = { get: () => { throw new Error("DB weg"); } };
  globalThis.__zeilen = new Proxy([], kaputt);
  let geworfen = false;
  try { await tagesstand(); } catch { geworfen = true; }
  globalThis.__zeilen = [];
  pruefe("eine kaputte Datenbank kippt die Budgetprüfung nicht", !geworfen);
}

// A configured limit is meaningful only if we can check the ledger.
{
  const rows = globalThis.__zeilen;
  const broken = new Proxy([], {get: () => { throw Error("offline fixture"); }});
  globalThis.__zeilen = broken;
  process.env.LUKAS_TAGESBUDGET_STOPP = "5000";
  const locked = await budgetTor();
  pruefe("unavailable ledger pauses unattended work", !locked.weiter && locked.stand.problem === "read");
  pruefe("owner exception remains explicit", (await budgetTor({ istBetreiber:true })).weiter);
  pruefe("missing ledger is not reported as zero", (await budgetHinweis()).includes("nicht zuverlässig"));
  process.env.LUKAS_TAGESBUDGET_STOPP = "0";
  pruefe("disabled limit stays disabled", (await budgetTor()).weiter);
  globalThis.__zeilen = rows;
  for (const limit of ["invalid","NaN","-1","1.25","Infinity"]) {
    process.env.LUKAS_TAGESBUDGET_STOPP = limit;
    const invalid = await budgetTor();
    pruefe("invalid limit does not silently disable the stop", !invalid.weiter && invalid.stand.problem === "invalid-limit");
  }
  process.env.LUKAS_TAGESBUDGET_STOPP = "5000";
  pruefe("temporary read failure can recover", (await budgetTor()).weiter);
  globalThis.__zeilen = broken;
  await verbucheTag({provider:"local",model:"offline",rein:10,raus:1});
  globalThis.__zeilen = rows;
  noteUnmeasuredUsage("local");
  pruefe("unbilled local inference does not create a missing receipt", (await budgetTor()).weiter);
  process.env.LUKAS_LOCAL_BILLABLE = "true";
  noteUnmeasuredUsage("local");
  const missing = await budgetTor();
  pruefe("an unmeasured response from a paid proxy prevents fresh autonomous work",
    !missing.weiter && missing.stand.problem === "invalid-usage");
  pruefe("a gap leaves operator override explicit", (await budgetTor({ istBetreiber:true })).weiter);
  delete process.env.LUKAS_LOCAL_BILLABLE;
  const before = globalThis.__zeilen.length;
  await verbucheTag({provider:"openai",model:"fixture",rein:-10,raus:1});
  pruefe("invalid counters cannot reduce a total", globalThis.__zeilen.length===before);
  globalThis.__zeilen = broken;
  await verbucheTag({provider:"openai",model:"fixture",rein:10,raus:1});
  globalThis.__zeilen = rows;
  const missed = await budgetTor();
  pruefe("a later read cannot repair a lost booking", !missed.weiter && missed.stand.problem === "write");
  delete process.env.LUKAS_TAGESBUDGET_STOPP;
}

if (fehler > 0) process.exit(1);
console.log("OK — Tagesbudget: zählt über Neustarts, bremst autonome Läufe, nicht Anna und nicht das lokale Modell.");
