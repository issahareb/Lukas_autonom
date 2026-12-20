// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Was passiert, wenn Lukas mitten in der Arbeit abgeschnitten wird.
 *
 * DER FALL ist der Normalfall, nicht der Sonderfall: ein autonomer Lauf darf
 * bis zu fuenfundzwanzig Minuten dauern, und Railway startet bei jedem Deploy
 * neu. Bis hierher war der Lauf dann einfach weg — die Episode blieb FUER
 * IMMER offen, und Lukas erfuhr beim naechsten Start nichts davon. Hatte der
 * abgerissene Lauf schon eine Mail geschickt oder einen Befehl abgesetzt,
 * konnte er es wiederholen, ohne es zu wissen.
 *
 * Geprueft werden fuenf Eigenschaften. Die dritte und die vierte sind die,
 * an denen so etwas kippt:
 *
 *  1. Ein abgerissener Lauf wird gefunden und abgeschlossen.
 *  2. Der Vermerk sagt, was WIRKLICH bekannt ist — dass er abriss. Keine
 *     erfundene Zusammenfassung: es KANN ein Ergebnis gegeben haben, es
 *     steht nur nirgends.
 *  3. Ein Lauf, der GERADE LAEUFT, wird NICHT angefasst. Waehrend eines
 *     Deploys laeuft der alte Prozess kurz weiter; wuerde man dessen Episode
 *     abschliessen, waere das schlimmer als das Problem.
 *  4. Der Hinweis warnt vor dem WIEDERHOLEN. Ein Hinweis, der nur "mach
 *     weiter" sagt, laedt zur doppelten Mail ein — und die Versandsperre
 *     deckt nur zehn Minuten ab, ein Neustart kann laenger her sein.
 *  5. Eine unerreichbare Datenbank bremst nichts aus. Der Start darf daran
 *     nicht scheitern.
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

// ── 1. und 2. Ein abgerissener Lauf wird gefunden und ehrlich vermerkt ───
globalThis.__episoden = [
  { id: 7, kind: "autonomer_lauf", startedAt: vorMinuten(90), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("a second check does not close an episode twice",
    (await closeInterruptedRuns()).length === 0);
  pruefe("der abgerissene Lauf wird gefunden", gefunden.length === 1 && gefunden[0].id === 7);
  pruefe("er wird abgeschlossen", globalThis.__episoden[0].endedAt instanceof Date);
  pruefe(
    "der Vermerk sagt, dass er ABGEBROCHEN wurde",
    /Abgebrochen/.test(globalThis.__episoden[0].summary),
  );
  pruefe(
    "und er behauptet NICHT, es habe kein Ergebnis gegeben",
    /steht nirgends|nachgesehen/.test(globalThis.__episoden[0].summary),
  );
  pruefe("die Laufzeit steht dabei", gefunden[0].minuten >= 89 && gefunden[0].minuten <= 91);
}

// Emulate two readers that both observe the same open row before the update.
globalThis.__episoden = [
  { id: 71, kind: "autonomer_lauf", startedAt: vorMinuten(90), endedAt: null, summary: "" },
];
{
  const two = await Promise.all([closeInterruptedRuns(), closeInterruptedRuns()]);
  pruefe("only one recovery notice for concurrent database updates", two.flat().length === 1);
}

// ── 3. Ein LAUFENDER Lauf wird nicht angefasst ───────────────────────────
/*
 * Waehrend eines Deploys laeuft der alte Prozess kurz weiter. Wuerde hier
 * dessen Episode abgeschlossen, waere die Reparatur schlimmer als der
 * Schaden: Lukas bekaeme gemeldet, seine eigene laufende Arbeit sei
 * abgebrochen — und wuerde anfangen, sie zu wiederholen.
 */
globalThis.__episoden = [
  { id: 8, kind: "autonomer_lauf", startedAt: vorMinuten(4), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("ein Lauf von vor vier Minuten gilt NICHT als abgerissen", gefunden.length === 0);
  pruefe("und er bleibt offen", globalThis.__episoden[0].endedAt === null);
}

// Und eine Episode ANDERER Art gehört nicht hierher.
globalThis.__episoden = [
  { id: 9, kind: "chat", startedAt: vorMinuten(300), endedAt: null, summary: "" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("ein offener Chat ist kein abgerissener autonomer Lauf", gefunden.length === 0);
  pruefe("er wird nicht angefasst", globalThis.__episoden[0].endedAt === null);
}

// Und ein bereits abgeschlossener Lauf wird nicht erneut erfasst.
globalThis.__episoden = [
  { id: 10, kind: "autonomer_lauf", startedAt: vorMinuten(300), endedAt: vorMinuten(280), summary: "fertig" },
];
{
  const gefunden = await closeInterruptedRuns();
  pruefe("ein abgeschlossener Lauf wird nicht noch einmal erfasst", gefunden.length === 0);
  pruefe("und sein Ergebnis bleibt stehen", globalThis.__episoden[0].summary === "fertig");
}

// ── 4. Der Hinweis warnt vor dem Wiederholen ─────────────────────────────
{
  pruefe("ohne Abbruch gibt es keinen Hinweis", recoveryNotice([]) === null);

  const text = recoveryNotice([{ id: 7, begonnen: vorMinuten(90), minuten: 90 }]);
  pruefe("mit Abbruch steht ein Hinweis da", typeof text === "string" && text.length > 50);
  /*
   * Das ist der eigentliche Punkt. Ein Hinweis, der nur "mach weiter" sagt,
   * ist schlimmer als keiner: er laedt dazu ein, eine Mail ein zweites Mal
   * zu schicken.
   */
  pruefe(
    "er warnt ausdrücklich davor, etwas mit Außenwirkung zu wiederholen",
    /[Ww]iederhol/.test(text) && /Außenwirkung/.test(text),
  );
  pruefe("er sagt, zuerst NACHZUSEHEN", /[Ss]ieh nach|nachsehen/.test(text));
  pruefe("und er nennt, wann es war", /\d{1,2}\.\d{1,2}\.\d{2,4}|\d{1,2}:\d{2}/.test(text));

  const zwei = recoveryNotice([
    { id: 7, begonnen: vorMinuten(90), minuten: 90 },
    { id: 8, begonnen: vorMinuten(200), minuten: 25 },
  ]);
  pruefe("bei zweien steht die Anzahl dabei", /2 frühere Läufe/.test(zwei));
}

// ── 5. Ohne Datenbank bremst es nichts aus ───────────────────────────────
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
  pruefe("eine kaputte Datenbank wirft nicht durch", !geworfen);
  pruefe("es kommt eine leere Liste zurück, kein Fehler", Array.isArray(gefunden) && gefunden.length === 0);
}
globalThis.__dbKaputt = false;

// ── Checkpoints: der naechste Lauf erfaehrt, welche Schritte schon liefen ──
globalThis.__episoden = [
  { id: 21, kind: "autonomer_lauf", startedAt: vorMinuten(120), endedAt: null, summary: "" },
];
globalThis.__schritte = [];
await recordCheckpoint(21, 1, "github_read_path", true, "README gelesen " + "x".repeat(500));
await recordCheckpoint(21, 2, "email_send", false, { fehler: "SMTP weg" });
await recordCheckpoint(99, 1, "web_search", true, "fremder Lauf");
{
  pruefe("ein Checkpoint wird auf 200 Zeichen gekürzt", globalThis.__schritte[0].kurz.length === 200);
  const gefunden = await closeInterruptedRuns();
  pruefe("der Lauf kennt seine zwei Schritte, nicht die eines anderen Laufs", gefunden[0]?.schritte?.length === 2);
  const text = recoveryNotice(gefunden) ?? "";
  pruefe("der Hinweis nennt die Schritte in Reihenfolge", /Schritt 1: github_read_path ok[\s\S]*Schritt 2: email_send FEHLER/.test(text));
  pruefe("und mahnt trotzdem, die Wirkung an der Sache zu prüfen", /an der Sache prüfen/.test(text));
}
{
  // Mit Checkpoints kein "steht nirgends" direkt ueber der Liste der Schritte.
  const mit = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5, schritte: [{ werkzeug: "bash", ok: true, kurz: "" }] }]) ?? "";
  const ohne = recoveryNotice([{ id: 1, begonnen: new Date(), minuten: 5 }]) ?? "";
  pruefe("mit Checkpoints widerspricht sich der Hinweis nicht", !/steht nirgends/.test(mit) && /steht unten/.test(mit));
  pruefe("ohne Checkpoints sagt er ehrlich, dass nichts bekannt ist", /keine Checkpoints/.test(ohne));
}

// ── Nachpruefung nach dem Neustart: junge offene Laeufe ────────────────────
{
  const jetzt = Date.now();
  globalThis.__episoden = [];
  pruefe("nichts offen: keine Nachprüfung", (await delayUntilRecoveryCheck(jetzt)) === null);
  globalThis.__episoden = [
    { id: 31, kind: "autonomer_lauf", startedAt: new Date(jetzt - 10 * 60_000), endedAt: null, summary: "" },
    { id: 32, kind: "autonomer_lauf", startedAt: new Date(jetzt - 25 * 60_000), endedAt: null, summary: "" },
    { id: 33, kind: "chat", startedAt: new Date(jetzt - 1 * 60_000), endedAt: null, summary: "" },
  ];
  const ms = await delayUntilRecoveryCheck(jetzt);
  pruefe("ein Lauf, der 10 Min. vor dem Abriss begann, wird nach ~21 Min. geprüft, nicht erst im nächsten Takt",
    ms === (30 - 10 + 1) * 60_000);
  globalThis.__episoden = [{ id: 34, kind: "autonomer_lauf", startedAt: new Date(jetzt - 90 * 60_000), endedAt: null, summary: "" }];
  pruefe("ein schon alter Lauf: sofort prüfbar (0)", (await delayUntilRecoveryCheck(jetzt)) === 0);
  globalThis.__dbKaputt = true;
  pruefe("kaputte Datenbank: keine Nachprüfung, kein Absturz", (await delayUntilRecoveryCheck(jetzt)) === null);
  globalThis.__dbKaputt = false;
}

// ── Verdrahtung in autonomy.ts ─────────────────────────────────────────────
{
  const { readFileSync } = await import("node:fs");
  const a = readFileSync("src/lib/autonomy.ts", "utf8");
  pruefe("die Nachprüfung startet nur bei Unterbrechung einen Lauf", /if \(nurBeiUnterbrechung && !unterbrechung\)/.test(a));
  pruefe("sie wird beim Start geplant, vor dem ersten eigenen Lauf", /delayUntilRecoveryCheck\(\)\.then[\s\S]*\.finally\(safeRun\)/.test(a));
  pruefe("unter derselben Sperre wie jeder Lauf", /mitSperre\("autonomie", \(\) => runAutonomyCycle\(false, true\)\)/.test(a));
  pruefe("stopAutonomy räumt auch die Nachprüfung ab", /clearTimeout\(nachpruefTimer\)/.test(a));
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
