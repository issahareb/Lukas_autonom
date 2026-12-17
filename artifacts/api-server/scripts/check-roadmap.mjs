// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Prueft die reinen Teile der Roadmap-Bausteine ohne Datenbank:
 *   - Zeitplan: naechster Lauf in der Zone des Auftrags, auch ueber die Zeitumstellung
 *   - Skills: Name, gedeckelte Uebersicht (Progressive Disclosure)
 *   - Alarm: feste Adresse, hoechstens eine Mail je 30 Minuten, erst markieren, dann senden
 *   - RRF: Rangfusion bevorzugt Treffer, die mehrere Verfahren oben sehen
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".roadmap-check-"));
const attrappe = join(dir, "db.mjs");
writeFileSync(attrappe, `
globalThis.__abfragen = [];
globalThis.__zeilen = [];
export const pool = { query: async (sql, werte) => { globalThis.__abfragen.push({ sql, werte }); return { rows: /^\\s*SELECT/.test(sql) ? globalThis.__zeilen : [] }; } };
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
`);
const eintrag = join(dir, "alles.ts");
writeFileSync(eintrag, `
export * from "${join(process.cwd(), "src/lib/zeitplan-rechnung.ts")}";
export { skillName, skillUebersicht } from "${join(process.cwd(), "src/lib/skills.ts")}";
export { pruefeAlarme, alarmText } from "${join(process.cwd(), "src/lib/alarm.ts")}";
export { rrf, rrfNormiert } from "${join(process.cwd(), "src/lib/rrf.ts")}";
`);
const out = join(dir, "r.mjs");
await build({
  entryPoints: [eintrag], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
  alias: { "@workspace/db": attrappe },
  plugins: [{ name: "l", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } }],
});
const m = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, ok) => { if (!ok) { console.error(`FEHLER: ${was}`); fehler++; } };
const berlin = (d) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
const B = "Europe/Berlin";

// ── Zeitplan ─────────────────────────────────────────────────────────────
{
  const p = m.pruefePlan({ art: "taeglich", zeit: "08:30" }, B);
  // Vor der Umstellung (Sa 28.03.2026 10:00 MEZ) -> So 29.03. 08:30 MESZ = 06:30 UTC
  const n = m.naechsterLauf(p, B, new Date("2026-03-28T09:00:00Z"));
  pruefe(`täglich 08:30 über Sommerzeit-Umstellung (${n.toISOString()})`, n.toISOString() === "2026-03-29T06:30:00.000Z");
  // Nach der Umstellung im Herbst: 25.10.2026 ist MEZ -> 07:30 UTC
  const h = m.naechsterLauf(p, B, new Date("2026-10-24T08:00:00Z"));
  pruefe(`täglich 08:30 über Winterzeit-Umstellung (${h.toISOString()})`, h.toISOString() === "2026-10-25T07:30:00.000Z");
  // Heute noch, wenn die Zeit noch nicht vorbei ist
  const heute = m.naechsterLauf(p, B, new Date("2026-06-10T05:00:00Z"));
  pruefe("heute noch, wenn 08:30 noch kommt", heute.toISOString() === "2026-06-10T06:30:00.000Z");
}
{
  const p = m.pruefePlan({ art: "werktags", zeit: "09:00" }, B);
  // Fr 12.06.2026 10:00 Berlin -> Mo 15.06. 09:00
  const n = m.naechsterLauf(p, B, new Date("2026-06-12T08:00:00Z"));
  pruefe(`werktags überspringt das Wochenende (${berlin(n)})`, n.toISOString() === "2026-06-15T07:00:00.000Z");
}
{
  const p = m.pruefePlan({ art: "woechentlich", zeit: "18:00", tage: [3, 3, 7] }, B);
  pruefe("Wochentage werden entdoppelt", p.tage.length === 2);
  // Do 11.06.2026 -> So 14.06. 18:00
  const n = m.naechsterLauf(p, B, new Date("2026-06-11T12:00:00Z"));
  pruefe(`wöchentlich Mi+So trifft den Sonntag (${berlin(n)})`, n.toISOString() === "2026-06-14T16:00:00.000Z");
}
{
  const p = m.pruefePlan({ art: "intervall", minuten: 30 }, B);
  const ab = new Date("2026-06-11T12:00:00Z");
  pruefe("Intervall rechnet ab jetzt", m.naechsterLauf(p, B, ab).getTime() - ab.getTime() === 30 * 60_000);
  let geworfen = 0;
  for (const kaputt of [{ art: "intervall", minuten: 5 }, { art: "taeglich", zeit: "25:00" }, { art: "woechentlich", zeit: "08:00", tage: [0] }, { art: "stuendlich" }, null]) {
    try { m.pruefePlan(kaputt, B); } catch (e) { if (e instanceof RangeError) geworfen++; }
  }
  pruefe("ungültige Pläne werden mit RangeError abgelehnt (5/5)", geworfen === 5);
  try { m.pruefePlan({ art: "taeglich", zeit: "08:00" }, "Mars/Olympus"); pruefe("unbekannte Zeitzone wird abgelehnt", false); }
  catch (e) { pruefe("unbekannte Zeitzone wird abgelehnt", e instanceof RangeError); }
  pruefe("Plantext lesbar", m.planText(m.pruefePlan({ art: "woechentlich", zeit: "07:00", tage: [1, 5] }, B), B) === "Mo, Fr 07:00 (Europe/Berlin)");
}

// ── Skills ───────────────────────────────────────────────────────────────
{
  pruefe("Skill-Name wird normalisiert", m.skillName("  Relaunch Check!! ") === "relaunch-check");
  try { m.skillName("!!!"); pruefe("leerer Name wird abgelehnt", false); } catch (e) { pruefe("leerer Name wird abgelehnt", e instanceof RangeError); }
  pruefe("keine Skills, kein Prompttext", m.skillUebersicht([]) === "");
  const viele = Array.from({ length: 40 }, (_, i) => ({ name: `skill-${i}`, beschreibung: "x".repeat(300) }));
  const text = m.skillUebersicht(viele);
  pruefe(`Übersicht bleibt gedeckelt (${text.length} Zeichen)`, text.length <= 900 + 60);
  pruefe("Übersicht verweist auf weitere", /weitere mit skill_lesen/.test(text));
  pruefe("Beschreibung wird gekürzt, Anleitung steht nie im Prompt", !/x{141}/.test(text));
}

// ── Alarm ────────────────────────────────────────────────────────────────
{
  const gesendet = [];
  const senden = async (an, betreff, text) => { gesendet.push({ an, betreff, text }); };
  delete process.env.LUKAS_ALARM_EMAIL;
  globalThis.__zeilen = [{ id: 1, betreff: "Server down", text: "503 seit 10 Min" }];
  pruefe("ohne feste Adresse keine Mail", (await m.pruefeAlarme(senden, 10_000_000)) === 0 && gesendet.length === 0);
  process.env.LUKAS_ALARM_EMAIL = "alarm@example.invalid";
  globalThis.__abfragen = [];
  const n = await m.pruefeAlarme(senden, 10_000_000);
  pruefe("dringende Meldung löst eine Mail aus", n === 1 && gesendet.length === 1);
  pruefe("an die feste Adresse", gesendet[0]?.an === "alarm@example.invalid");
  const idxUpdate = globalThis.__abfragen.findIndex((a) => /UPDATE lukas_meldungen SET alarmiert_at/.test(a.sql));
  pruefe("vor dem Senden markiert", idxUpdate > 0);
  pruefe("Abfrage nimmt nur offene, dringende, unalarmierte der letzten 24 h", /dringend AND status='offen' AND alarmiert_at IS NULL AND created_at > now\(\) - interval '24 hours'/.test(globalThis.__abfragen[0].sql));
  const zweite = await m.pruefeAlarme(senden, 10_000_000 + 10 * 60_000);
  pruefe("innerhalb von 30 Minuten keine zweite Mail", zweite === 0 && gesendet.length === 1);
  const dritte = await m.pruefeAlarme(senden, 10_000_000 + 31 * 60_000);
  pruefe("nach 30 Minuten wieder möglich", dritte === 1 && gesendet.length === 2);
  pruefe("Alarmtext nennt Anzahl und Betreff", /1 dringende Sache:[\s\S]*#1 Server down/.test(m.alarmText(globalThis.__zeilen)));
  delete process.env.LUKAS_ALARM_EMAIL;
}

// ── RRF ──────────────────────────────────────────────────────────────────
{
  const f = m.rrfNormiert([[1, 2, 3], [2, 1, 4], [5, 2]]);
  pruefe("Treffer, den alle drei Verfahren sehen, gewinnt", [...f.entries()].sort((a, b) => b[1] - a[1])[0][0] === 2);
  pruefe("Platz 1 in allen Listen ergibt 1.0", Math.abs(m.rrfNormiert([[7], [7]]).get(7) - 1) < 1e-9);
  pruefe("leere Listen zählen nicht gegen den Treffer", Math.abs(m.rrfNormiert([[7], []]).get(7) - 1) < 1e-9);
  pruefe("Duplikate verschieben keinen Folgerang", m.rrf([[1, 1, 2]]).get(2) === 1 / 62);
  pruefe("Doppelte in einer Liste zählen einmal", m.rrf([[1, 1, 1]]).get(1) === 1 / 61);
}

if (fehler) process.exit(1);
console.log("OK — Roadmap: Zeitplan (Sommer-/Winterzeit, werktags, wöchentlich, Intervall), Skills gedeckelt, Alarm gedrosselt und markiert, RRF fusioniert Ränge.");
