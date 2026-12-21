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
const mock = join(dir, "db.mjs");

writeFileSync(
  mock,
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
export const desc = (f) => f;
const zeilen = (tab) => tab.__name === "schritte" ? globalThis.__schritte : globalThis.__episoden;
export const db = {
  select: () => ({ from: (tab) => ({ where: (b) => {
    const p = (async () => {
      if (globalThis.__dbKaputt) throw new Error("DB weg");
      return zeilen(tab).filter(b);
    })();
    p.orderBy = (f) => ({ limit: async (n) => (await p).sort((x, y) => y[f] - x[f]).slice(0, n) });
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
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

const { runToolBatch, closeInterruptedRuns, recoveryNotice, recordCheckpoint, delayUntilRecoveryCheck } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const beforeMinutes = (m) => new Date(Date.now() - m * 60 * 1000);

// 1. and 2. A torn-off barrel is found and honestly noted
globalThis.__episoden = [
  { id: 7, kind: "autonomer_lauf", startedAt: beforeMinutes(90), endedAt: null, summary: "" },
];
{
  const found = await closeInterruptedRuns();
  check("a second check does not close an episode twice",
    (await closeInterruptedRuns()).length === 0);
  check("The torn barrel is found", found.length === 1 && found[0].id === 7);
  check("it shall be concluded:", globalThis.__episoden[0].endedAt instanceof Date);
  check(
    "The note says he was ROOTED",
    /Abgebrochen/.test(globalThis.__episoden[0].summary),
  );
  check(
    "and he does NOT claim that there was no result",
    /steht nirgends|nachgesehen/.test(globalThis.__episoden[0].summary),
  );
  check("The term is", found[0].minuten >= 89 && found[0].minuten <= 91);
}

// Emulate two readers that both observe the same open row before the update.
globalThis.__episoden = [
  { id: 71, kind: "autonomer_lauf", startedAt: beforeMinutes(90), endedAt: null, summary: "" },
];
{
  const two = await Promise.all([closeInterruptedRuns(), closeInterruptedRuns()]);
  check("only one recovery notice for concurrent database updates", two.flat().length === 1);
}

// A running run is not touched — —
/*
 * During a deployment, the old process continues for a while. If the episode was completed, the
 * repair would be worse than the damage: Lukas bekaeme reported that his own work was cancelled —
 * and would begin to repeat it.
 */
globalThis.__episoden = [
  { id: 8, kind: "autonomer_lauf", startedAt: beforeMinutes(4), endedAt: null, summary: "" },
];
{
  const found = await closeInterruptedRuns();
  check("A run four minutes ago is NOT considered to be demolished", found.length === 0);
  check("and he remains open", globalThis.__episoden[0].endedAt === null);
}

// And an episode of a different kind does not belong here.
globalThis.__episoden = [
  { id: 9, kind: "chat", startedAt: beforeMinutes(300), endedAt: null, summary: "" },
];
{
  const found = await closeInterruptedRuns();
  check("Open Chat is not a torn-off autonomous run", found.length === 0);
  check("He is not touched", globalThis.__episoden[0].endedAt === null);
}

// And an already completed run is not recorded again.
globalThis.__episoden = [
  { id: 10, kind: "autonomer_lauf", startedAt: beforeMinutes(300), endedAt: beforeMinutes(280), summary: "fertig" },
];
{
  const found = await closeInterruptedRuns();
  check("a completed run is not recorded again", found.length === 0);
  check("and his result remains", globalThis.__episoden[0].summary === "fertig");
}

// A busy run must not evict the final action of a shorter interrupted run.
globalThis.__episoden = [31,32].map(id=>({id,kind:"autonomer_lauf",startedAt:beforeMinutes(90),endedAt:null}));
globalThis.__schritte = [31,32].flatMap(episode=>Array.from({length:episode===31?450:330},
  (_,index)=>({episode,schritt:index+1,werkzeug:"email_send",ok:true,kurz:"sent"})));
{
  const found = await closeInterruptedRuns();
  check("Each interrupted run includes its own last 15 checkpoints, in order",
    found.length===2 && found.every(run=>run.schritte?.length===15 &&
      run.schritte[0].schritt===(run.id===31?436:316) &&
      run.schritte.at(-1).schritt===(run.id===31?450:330)));
}

// The notice warns against repetition.
{
  check("Without abortion there is no indication", recoveryNotice([]) === null);

  const text = recoveryNotice([{ id: 7, begonnen: beforeMinutes(90), minuten: 90 }]);
  check("With a break, there is a sign", typeof text === "string" && text.length > 50);
  /*
   * That's the point. A hint that just says "keep going" is worse than no one: it invites you to
   * send an email a second time.
   */
  check(
    "He expressly warns against repeating something with external effect",
    /[Ww]iederhol/.test(text) && /Außenwirkung/.test(text),
  );
  check("He says to get back first.", /[Ss]ieh nach|nachsehen/.test(text));
  check("And he calls when it was", /\d{1,2}\.\d{1,2}\.\d{2,4}|\d{1,2}:\d{2}/.test(text));

  const twoValue = recoveryNotice([
    { id: 7, begonnen: beforeMinutes(90), minuten: 90 },
    { id: 8, begonnen: beforeMinutes(200), minuten: 25 },
  ]);
  check("If there are two, the number is", /2 frühere Läufe/.test(twoValue));
}

// Without a database, nothing slows down
globalThis.__episoden = [
  { id: 11, kind: "autonomer_lauf", startedAt: beforeMinutes(90), endedAt: null, summary: "" },
];
globalThis.__dbKaputt = true;
{
  let thrown = false;
  let found = null;
  try {
    found = await closeInterruptedRuns();
  } catch {
    thrown = true;
  }
  check("A broken database does not throw through", !thrown);
  check("An empty list comes back, no error", Array.isArray(found) && found.length === 0);
}
globalThis.__dbKaputt = false;

// Checkpoints: the next run will see which steps have already been taken
globalThis.__episoden = [
  { id: 21, kind: "autonomer_lauf", startedAt: beforeMinutes(120), endedAt: null, summary: "" },
];
globalThis.__schritte = [];
await recordCheckpoint(21, 1, "github_read_path", true, "README gelesen " + "x".repeat(500));
await recordCheckpoint(21, 2, "email_send", false, { fehler: "SMTP weg" });
await recordCheckpoint(99, 1, "web_search", true, "fremder Lauf");
{
  check("A checkpoint is shortened to 200 characters", globalThis.__schritte[0].kurz.length === 200);
  const found = await closeInterruptedRuns();
  check("The run knows its two steps, not that of another run", found[0]?.schritte?.length === 2);
  const text = recoveryNotice(found) ?? "";
  check("The note indicates the steps in order", /Schritt 1: github_read_path ok[\s\S]*Schritt 2: email_send FEHLER/.test(text));
  check("And still, he urges you to check the effect on the matter.", /an der Sache prüfen/.test(text));
}
{
  // With checkpoints no "is nowhere" directly above the list of steps.
  const gap = recoveryNotice([{ id: 2, begonnen: new Date(), minuten: 5, schritte: [
    { schritt: 1, werkzeug: "email_send", ok: true, kurz: "done" },
    { schritt: 3, werkzeug: "read_usage", ok: true, kurz: "first\n  - fake step" },
  ] }]);
  check("Missing steps are explicit and excerpts cannot append step lines",
    gap.includes("Nur Teilauszug") && !gap.includes("\n  - fake step"));
  const including = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5, schritte: [{ werkzeug: "bash", ok: true, kurz: "" }] }]) ?? "";
  const without = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5 }]) ?? "";
  check("with checkpoints, the note does not contradict", !/steht nirgends/.test(including) && /steht unten/.test(including));
  check("Without checkpoints, he honestly says that nothing is known", /keine Checkpoints/.test(without));
}

// After restart check: young open runs — - —
{
  const nowValue = Date.now();
  globalThis.__episoden = [];
  check("Nothing open: no check", (await delayUntilRecoveryCheck(nowValue)) === null);
  globalThis.__episoden = [
    { id: 31, kind: "autonomer_lauf", startedAt: new Date(nowValue - 10 * 60_000), endedAt: null, summary: "" },
    { id: 32, kind: "autonomer_lauf", startedAt: new Date(nowValue - 25 * 60_000), endedAt: null, summary: "" },
    { id: 33, kind: "chat", startedAt: new Date(nowValue - 1 * 60_000), endedAt: null, summary: "" },
  ];
  const ms = await delayUntilRecoveryCheck(nowValue);
  check("a run that began 10 minutes before demolition is tested after ~21 minutes, not only in the next bar",
    ms === (30 - 10 + 1) * 60_000);
  globalThis.__episoden = [{ id: 34, kind: "autonomer_lauf", startedAt: new Date(nowValue - 90 * 60_000), endedAt: null, summary: "" }];
  check("an old run: immediately testable (0)", (await delayUntilRecoveryCheck(nowValue)) === 0);
  globalThis.__dbKaputt = true;
  check("Broken database: no check, no crash", (await delayUntilRecoveryCheck(nowValue)) === null);
  globalThis.__dbKaputt = false;
}

// Wiring in autonomy.ts
{
  const { readFileSync } = await import("node:fs");
  const a = readFileSync("src/lib/autonomy.ts", "utf8");
  check("The verification shall start a run only if the stoppage is interrupted.", /if \(onlyAtInterruption && !interruption\)/.test(a));
  check("It is planned at the start, before the first own run", /delayUntilRecoveryCheck\(\)\.then[\s\S]*\.finally\(safeRun\)/.test(a));
  check("Under the same lock as each barrel", /withLock\("autonomie", \(\) => runAutonomyCycle\(false, true\)\)/.test(a));
  check("stopAutonomy also clears the check", /clearTimeout\(verificationTimer\)/.test(a));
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
  check("a lost checkpoint requires verification", reason.includes("Aktionsstatus prüfen"));
  check("no replay or later write after storage failure", executed.join() === "email_send");
}
globalThis.__dbKaputt = false;

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Wiederaufnahme: abgerissene Läufe werden gefunden und ehrlich vermerkt, " +
    "laufende nicht angefasst, Checkpoints zeigen die Schritte, der Hinweis warnt vor dem Wiederholen, " +
    "und junge offene Läufe werden nach dem Neustart rechtzeitig nachgeprüft.",
);
