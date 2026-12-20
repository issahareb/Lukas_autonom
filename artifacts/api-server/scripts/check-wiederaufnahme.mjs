// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What happens when Lukas is cut off in the middle of work. THE CASE is the normal case, not the
 * special case: an autonomous run can last up to twenty-five minutes, and Railway starts again with
 * each deploy. So far, the run was gone — the episode was always open, and Lukas didn't know about
 * it at the next start. If the run had already sent an email or issued a command, he could repeat it
 * without knowing it. Five properties are tested. The third and fourth are those that are tipped on:
 * 1. A torn barrel is found and completed. 2. The note says what is REALLY known — that it torn off.
 * No contrived summary: there CAN have been a result, it just stands nowhere. 3. A run, the GREEN
 * LAEUFT, is NOT touched. During a deploy, the old process continues for a short time; if you were
 * to complete its episode, it would be worse than the problem. A note that just says "go ahead"
 * invites you to double mail — and the shipping block covers only ten minutes, a restart can be
 * longer. 5 An unattainable database doesn't slow down anything.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".wiederaufnahme-check-"));
const out = join(dir, "w.mjs");
const attrappe = join(dir, "db.mjs");

writeFileSync(
  attrappe,
  `globalThis.__episoden = [];
globalThis.__dbKaputt = false;
const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
globalThis.__schritte = [];
export const episodesTable = t("episoden");
export const laufSchritteTable = t("schritte");
export const eq = (f, w) => (z) => z[f] === w;
export const isNull = (f) => (z) => z[f] === null || z[f] === undefined;
export const lt = (f, w) => (z) => new Date(z[f]).getTime() < new Date(w).getTime();
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const inArray = (f, w) => (z) => w.includes(z[f]);
export const asc = (f) => f;
const zeilen = (tab) => tab.__name === "schritte" ? globalThis.__schritte : globalThis.__episoden;
export const db = {
  select: () => ({ from: (tab) => ({ where: (b) => {
    const p = (async () => {
      if (globalThis.__dbKaputt) throw new Error("DB weg");
      return zeilen(tab).filter(b);
    })();
    p.orderBy = (f) => ({ limit: async (n) => (await p).sort((x, y) => x[f] - y[f]).slice(0, n) });
    return p;
  } }) }),
  update: () => ({ set: (w) => ({ where: (b) => ({ returning: async () => {
    const changed = globalThis.__episoden.filter(b);
    for (const z of changed) Object.assign(z, w);
    return changed;
  } }) }) }),
  insert: (tab) => ({ values: async (v) => {
    if (globalThis.__dbKaputt) throw new Error("DB weg");
    zeilen(tab).push(v);
  } }),
};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };`,
);

await build({
  stdin: {
    contents: 'export * from "./src/lib/run-recovery"; export { runToolBatch } from "./src/lib/tool-batch";',
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } },
  ],
  logLevel: "silent",
});

const { runToolBatch, closeInterruptedRuns, recoveryNotice, recordCheckpoint, delayUntilRecoveryCheck } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const vorMinuten = (m) => new Date(Date.now() - m * 60 * 1000);

// 1. and 2. A torn-off barrel is found and honestly noted
globalThis.__episoden = [
  { id: 7, kind: "autonomer_lauf", startedAt: vorMinuten(90), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("a second check does not close an episode twice",
    (await closeInterruptedRuns()).length === 0);
  pruefe("The torn barrel is found", gefunden.length === 1 && gefunden[0].id === 7);
  pruefe("it shall be concluded:", globalThis.__episoden[0].endedAt instanceof Date);
  pruefe(
    "der Vermerk sagt, dass er ABGEBROCHEN wurde",
    /Abgebrochen/.test(globalThis.__episoden[0].summary),
  );
  pruefe(
    "und er behauptet NICHT, es habe kein Ergebnis gegeben",
    /steht nirgends|nachgesehen/.test(globalThis.__episoden[0].summary),
  );
  pruefe("The term is", gefunden[0].minuten >= 89 && gefunden[0].minuten <= 91);
}

// Emulate two readers that both observe the same open row before the update.
globalThis.__episoden = [
  { id: 71, kind: "autonomer_lauf", startedAt: vorMinuten(90), endedAt: null, summary: "" },
];
{
  const two = await Promise.all([closeInterruptedRuns(), closeInterruptedRuns()]);
  pruefe("only one recovery notice for concurrent database updates", two.flat().length === 1);
}

// A running run is not touched — —
/*
 * During a deployment, the old process continues for a while. If the episode was completed, the
 * repair would be worse than the damage: Lukas bekaeme reported that his own work was cancelled —
 * and would begin to repeat it.
 */
globalThis.__episoden = [
  { id: 8, kind: "autonomer_lauf", startedAt: vorMinuten(4), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("A run four minutes ago is NOT considered to be demolished", gefunden.length === 0);
  pruefe("and he remains open", globalThis.__episoden[0].endedAt === null);
}

// And an episode of a different kind does not belong here.
globalThis.__episoden = [
  { id: 9, kind: "chat", startedAt: vorMinuten(300), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("Open Chat is not a torn-off autonomous run", gefunden.length === 0);
  pruefe("He is not touched", globalThis.__episoden[0].endedAt === null);
}

// And an already completed run is not recorded again.
globalThis.__episoden = [
  { id: 10, kind: "autonomer_lauf", startedAt: vorMinuten(300), endedAt: vorMinuten(280), summary: "fertig" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("a completed run is not recorded again", gefunden.length === 0);
  pruefe("and his result remains", globalThis.__episoden[0].summary === "fertig");
}

// The Note warns against repetition — Strategie • ÷ -
{
  pruefe("Without abortion there is no indication", recoveryNotice([]) === null);

  const text = recoveryNotice([{ id: 7, begonnen: vorMinuten(90), minuten: 90 }]);
  pruefe("With a break, there is a sign", typeof text === "string" && text.length > 50);
  /*
   * That's the point. A hint that just says "keep going" is worse than no one: it invites you to
   * send an email a second time.
   */
  pruefe(
    "er warnt ausdrücklich davor, etwas mit Außenwirkung zu wiederholen",
    /[Ww]iederhol/.test(text) && /Außenwirkung/.test(text),
  );
  pruefe("He says to get back first.", /[Ss]ieh nach|nachsehen/.test(text));
  pruefe("And he calls when it was", /\d{1,2}\.\d{1,2}\.\d{2,4}|\d{1,2}:\d{2}/.test(text));

  const zwei = recoveryNotice([
    { id: 7, begonnen: vorMinuten(90), minuten: 90 },
    { id: 8, begonnen: vorMinuten(200), minuten: 25 },
  ]);
  pruefe("If there are two, the number is", /2 frühere Läufe/.test(zwei));
}

// Without a database, nothing slows down
globalThis.__episoden = [
  { id: 11, kind: "autonomer_lauf", startedAt: vorMinuten(90), endedAt: null, summary: "" },
];
globalThis.__dbKaputt = true;
{
  let geworfen = false;
  let gefunden = null;
  try {
    gefunden = await closeInterruptedRuns();
  } catch {
    geworfen = true;
  }
  pruefe("A broken database does not throw through", !geworfen);
  pruefe("An empty list comes back, no error", Array.isArray(gefunden) && gefunden.length === 0);
}
globalThis.__dbKaputt = false;

// Checkpoints: the next run will see which steps have already been taken
globalThis.__episoden = [
  { id: 21, kind: "autonomer_lauf", startedAt: vorMinuten(120), endedAt: null, summary: "" },
];
globalThis.__schritte = [];
await recordCheckpoint(21, 1, "github_read_path", true, "README gelesen " + "x".repeat(500));
await recordCheckpoint(21, 2, "email_send", false, { fehler: "SMTP weg" });
await recordCheckpoint(99, 1, "web_search", true, "fremder Lauf");
{
  pruefe("A checkpoint is shortened to 200 characters", globalThis.__schritte[0].kurz.length === 200);
  const gefunden = await closeInterruptedRuns();
  pruefe("The run knows its two steps, not that of another run", gefunden[0]?.schritte?.length === 2);
  const text = recoveryNotice(gefunden) ?? "";
  pruefe("The note indicates the steps in order", /Schritt 1: github_read_path ok[\s\S]*Schritt 2: email_send FEHLER/.test(text));
  pruefe("And still, he urges you to check the effect on the matter.", /an der Sache prüfen/.test(text));
}
{
  // With checkpoints no "is nowhere" directly above the list of steps.
  const mit = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5, schritte: [{ werkzeug: "bash", ok: true, kurz: "" }] }]) ?? "";
  const ohne = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5 }]) ?? "";
  pruefe("with checkpoints, the note does not contradict", !/steht nirgends/.test(mit) && /steht unten/.test(mit));
  pruefe("Without checkpoints, he honestly says that nothing is known", /keine Checkpoints/.test(ohne));
}

// After restart check: young open runs — - —
{
  const jetzt = Date.now();
  globalThis.__episoden = [];
  pruefe("Nothing open: no check", (await delayUntilRecoveryCheck(jetzt)) === null);
  globalThis.__episoden = [
    { id: 31, kind: "autonomer_lauf", startedAt: new Date(jetzt - 10 * 60_000), endedAt: null, summary: "" },
    { id: 32, kind: "autonomer_lauf", startedAt: new Date(jetzt - 25 * 60_000), endedAt: null, summary: "" },
    { id: 33, kind: "chat", startedAt: new Date(jetzt - 1 * 60_000), endedAt: null, summary: "" },
  ];
  const ms = await delayUntilRecoveryCheck(jetzt);
  pruefe("a run that began 10 minutes before demolition is tested after ~21 minutes, not only in the next bar",
    ms === (30 - 10 + 1) * 60_000);
  globalThis.__episoden = [{ id: 34, kind: "autonomer_lauf", startedAt: new Date(jetzt - 90 * 60_000), endedAt: null, summary: "" }];
  pruefe("an old run: immediately testable (0)", (await delayUntilRecoveryCheck(jetzt)) === 0);
  globalThis.__dbKaputt = true;
  pruefe("Broken database: no check, no crash", (await delayUntilRecoveryCheck(jetzt)) === null);
  globalThis.__dbKaputt = false;
}

// Wiring in autonomy.ts
{
  const { readFileSync } = await import("node:fs");
  const a = readFileSync("src/lib/autonomy.ts", "utf8");
  pruefe("The verification shall start a run only if the stoppage is interrupted.", /if \(nurBeiUnterbrechung && !unterbrechung\)/.test(a));
  pruefe("It is planned at the start, before the first own run", /delayUntilRecoveryCheck\(\)\.then[\s\S]*\.finally\(safeRun\)/.test(a));
  pruefe("Under the same lock as each barrel", /mitSperre\("autonomie", \(\) => runAutonomyCycle\(false, true\)\)/.test(a));
  pruefe("stopAutonomy also clears the check", /clearTimeout\(nachpruefTimer\)/.test(a));
}
globalThis.__dbKaputt = true;
{
  const executed = [];
  let reason = "";
  try {
    await runToolBatch([{name:"email_send"}, {name:"send_sms"}], async ({ name }) => {
      executed.push(name);
      await recordCheckpoint(1, executed.length, name, true, "fixture");
    });
  } catch (error) { reason = error.message; }
  pruefe("a lost checkpoint requires verification", reason.includes("Aktionsstatus prüfen"));
  pruefe("no replay or later write after storage failure", executed.join() === "email_send");
}
globalThis.__dbKaputt = false;

if (fehler > 0) process.exit(1);
console.log(
  "OK — Wiederaufnahme: abgerissene Läufe werden gefunden und ehrlich vermerkt, " +
    "laufende nicht angefasst, Checkpoints zeigen die Schritte, der Hinweis warnt vor dem Wiederholen, " +
    "und junge offene Läufe werden nach dem Neustart rechtzeitig nachgeprüft.",
);
