// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Setting, not only as a default: on the server here is the real project of the operator.
delete process.env.LUKAS_PROJECTS;
process.env.LUKAS_PROJEKTE = JSON.stringify([{ id: "marktbb", titel: "MarktBB Köln", domain: "marktbbkoeln.de", repository: "beispiel/Marktbbkoeln", aliases: ["marktbb", "markt bb", "marktbb köln", "markt bb köln", "marktbbkoeln", "marktbbkoeln.de", "www.marktbbkoeln.de", "beispiel/Marktbbkoeln", "github.com/beispiel/Marktbbkoeln"] }]);

const dir = await mkdtemp(join(tmpdir(), "lukas-verbrauch-"));
const stub = join(dir, "db.mjs");
try {
  await writeFile(stub, `
export const db = {};
export const tageskostenTable = {}, liveVerbrauchTable = {}, openaiGuthabenTable = {};
export const verbrauchAuftraege = {}, verbrauchAufrufe = {};
export const and = (...conditions) => row => conditions.every(fn => fn(row)), isNull = () => {}, desc = () => {};
export const meldungen = {id: 'id'};
export const gte = () => {};
export const lt = () => {}; export const lte = () => {};
export const asc = x => x;
export const eq = (k,v) => row => row[k] === v;
export const inArray = (k,v) => row => v.includes(row[k]);
export const sql = (parts, ...values) => ({parts, values});
sql.raw = () => row => row.automatic !== true;
`);
  const outfile = join(dir, "test.mjs");
  await build({ stdin: { contents: `
export * from './src/lib/usage-report';
export * from './src/lib/project-aliases';
export * from './src/lib/project-context';
export * from './src/lib/notification-status';
export * from './src/lib/merge-notifications';
export * from './src/lib/live-usage';
export * from '@workspace/db';
`, resolveDir: process.cwd() }, outfile, bundle: true, platform: "node", format: "esm", alias: { "@workspace/db": stub, "drizzle-orm": stub }, logLevel: "silent" });
  const m = await import(outfile);
  const now = new Date("2026-10-05T00:01:00Z");
  const costs = [
    { tag: "2026-10-04", provider: "openai", model: "same", aufrufe: 4, rein: 1_000_000, raus: 200_000, ausCache: 400_000, inCache: 0 },
    { tag: "2026-10-04", provider: "openai", model: "same", quelle: "chat", aufrufe: 2, rein: 10, raus: 20, ausCache: 30, inCache: 40 },
    { tag: "2026-09-01", provider: "openai", model: "old", aufrufe: 1, rein: 9999, raus: 0, ausCache: 0, inCache: 0 },
  ];
  const live = [
    { model: "gpt-live-1", quelle: "telefon", sekunden: 90, beendet: true, gestartetAt: new Date("2026-10-04T23:59:00Z") },
    { model: "gpt-live-1", quelle: "telefon", sekunden: null, beendet: false, gestartetAt: now },
  ];
  const r = m.fasseVerbrauchZusammen(costs, live, 14, now);
  assert.match(m.formatiereVerbrauch(r), /Cache-Lesen 30 \(38 % der Eingabe\)/, "reads divided by fresh + reads + writes");
  assert.equal(r.tageswerte.length, 14);
  const yesterday = r.tageswerte.at(-2), today = r.tageswerte.at(-1);
  assert.equal(yesterday.gesamt, 1_600_100, "each cache class counted once");
  assert.equal(yesterday.erfasst, true);
  assert.equal(today.erfasst, false, "no rows do not prove zero consumption");
  assert.equal(today.liveOhneMesswert, 1); assert.equal(today.liveOffen, 1);
  assert.equal(yesterday.liveSekunden, 90, "Live stays separate from tokens");
  assert.deepEqual(r.modelle.map(x => x.quelle), ["unzugeordnet", "chat"]);
  assert.equal(r.liveModelle[0].sitzungen, 2);
  assert.equal(r.liveModelle[0].sekunden, 90);

  for (const alias of ["MarktBB", "Markt BB", "Markt-BB Köln", "marktbbkoeln.de", "https://www.marktbbkoeln.de/", "beispiel/Marktbbkoeln", "https://github.com/beispiel/Marktbbkoeln"]) {
    assert.equal(m.projektSchluessel(alias), "marktbb", alias);
    assert.equal(m.projekteImText(`Was weißt du über ${alias}?`)[0]?.id, "marktbb", alias);
  }
  assert.equal(m.projekteImText("Prüfe MarktBB.").length, 1);
  assert.equal(m.projekteImText("https://marktbbkoeln.de/kontakt").length, 1);
  for (const unrelated of ["MarktBot", "MarktbbExtra", "https://marktbbkoeln.de.evil.example/", "https://github.com/other/Marktbbkoeln", "https://github.com/beispiel/Marktbbkoeln-other"]) {
    assert.equal(m.projektFuerAlias(unrelated), undefined);
    assert.equal(m.projekteImText(unrelated).length, 0, unrelated);
  }
  assert.ok(m.aliasSchluessel(["marktbb"]).includes("markt_bb"));
  assert.match(m.projektKontext("Markt BB"), /beispiel\/Marktbbkoeln/);
  assert.equal(m.projektKontext("MarktBot"), "");
  for (const alias of ["project:marktbb", "https://marktbbkoeln.de/kontakt?test=1", "https://github.com/beispiel/Marktbbkoeln.git"]) {
    assert.equal(m.projektSchluessel(alias), "marktbb", alias);
    assert.equal(m.projekteImText(`Prüfe ${alias}`)[0]?.id, "marktbb", alias);
  }
  for (const spoof of ["https://marktbbkoeln.de@evil.example/", "https://evil.example/MarktBB", "https://marktbbkoeln.de:8443/", "other@marktbbkoeln.de"]) {
    assert.equal(m.projekteImText(spoof).length, 0, spoof);
  }
  const sources = [
    {kind:"graph",id:51,text:'[Graph] markt_bb → has_task: "Formular prüfen" (unbelegt)',observedAt:new Date("2026-11-07T12:00:00Z")},
    {kind:"claim",id:52,text:'[Wissen] MarktBB → repository: "beispiel/Marktbbkoeln" (verifiziert)'},
    {kind:"claim",id:53,text:'[Wissen] MarktBB → has_decision: "Keine neue Datenbank" (unbelegt)'},
    {kind:"memory",id:54,text:'MarktBot verwendet eine andere Datenbank'},
  ];
  const pack=m.projektGedachtnis("Was ist bei MarktBB noch offen?",sources);
  assert.match(pack,/gespeicherte Quellen, kein geprüfter Live-Status/);
  assert.ok(pack.indexOf("Aufgaben und Blocker:")<pack.indexOf("Technik und Artefakte:"));
  assert.match(pack,/graph #51; Stand 2026-11-07T12:00:00.000Z/);
  assert.equal(pack.match(/Formular prüfen/g)?.length,1,"source appears once, never in both pack and rest");
  assert.ok(!pack.includes("MarktBot"),"unrelated project is excluded");
  assert.match(m.projektGedachtnis("Wie ist marktbbkoeln.de technisch aufgebaut?",sources),/Technik und Artefakte:[\s\S]*Aufgaben und Blocker:/);
  assert.match(m.projektGedachtnis("Markt BB",[]),/Kein belegter Zustand oder Fortschritt/);
  assert.ok(m.projektGedachtnis("MarktBB",Array.from({length:50},(_,id)=>({kind:"memory",id,text:"MarktBB "+"x".repeat(2000)}))).length<=6000);
  assert.ok(!m.projektGedachtnis("Allgemeine Frage",sources).includes("[Projektkontext:"));

  const old = { createdAt: new Date("2026-09-01"), geprueftAt: null };
  assert.equal(m.meldungIstVeraltet(old, now.getTime()), true);
  assert.equal(m.meldungIstVeraltet({ ...old, geprueftAt: now }, now.getTime()), false);
  assert.equal(m.normalisiereBetreff("  MARKTBB — Zugang fehlt! "), m.normalisiereBetreff("MarktBB: Zugang fehlt"));

  let rows = [
    { id: 1, betreff: "Doppel", text: "Quelle vollständig", dringend: true, status: "offen", createdAt: now },
    { id: 2, betreff: "Ziel", text: "Ziel vollständig", dringend: false, status: "offen", createdAt: now },
  ];
  const tx = {
    select: () => ({ from: () => ({ where: pred => ({ orderBy: () => ({ for: async lock => { assert.equal(lock, "update"); return rows.filter(pred); } }) }) }) }),
    update: () => ({ set: values => ({ where: async pred => rows.filter(pred).forEach(row => Object.assign(row, values)) }) }),
  };
  m.db.transaction = async fn => { const copy = structuredClone(rows); try { return await fn(tx); } catch(e) { rows = copy; throw e; } };
  await m.fuehreMeldungenZusammen(1,2);
  assert.equal(rows[1].status, "offen"); assert.equal(rows[1].dringend, true);
  assert.match(rows[1].text, /Ziel vollständig[\s\S]*Quelle vollständig/);
  assert.equal(rows[0].gelesen, true, "merge is not an invented owner answer");
  assert.equal(rows[0].status, "erledigt");
  await assert.rejects(m.fuehreMeldungenZusammen(1,2), /offene/);
  await assert.rejects(m.fuehreMeldungenZusammen(2,2), /verschiedene/);

  let balance;
  m.db.insert = () => ({ values: value => ({ onConflictDoUpdate: ({set}) => ({ returning: async () => { balance = {...value, ...set}; return [balance]; } }) }) });
  await m.bestaetigeGuthaben(17.25, "Test organisation");
  assert.equal(balance.usd, 17.25); assert.equal(balance.id, 1); assert.ok(balance.bestaetigtAt instanceof Date);
  console.log("OK — Consumption exact, gaps visible, project aliases limited, message merger remains open, balances dated.");
} finally { await rm(dir, { recursive: true, force: true }); }
