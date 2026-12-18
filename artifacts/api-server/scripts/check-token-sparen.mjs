// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Token-Sparen, zweite Stufe:
 *   - Lese-Cache: gleiches Lesen in 5 Minuten nicht neu holen; Fehler nie;
 *     Wirkung leert den Cache
 *   - Ergebnis per Referenz: gekuerzte Ergebnisse bleiben lesbar, ohne neuen Abruf
 *   - Deterministische Vorpruefung: ohne Arbeitsbeleg kein bezahlter Pruefaufruf
 *   - Adaptive Denktiefe: nur anheben, nie senken; nur fuer Reasoning-Modelle
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".tokensparen-check-"));
const attrappe = join(dir, "attrappe.mjs");
writeFileSync(attrappe, `
export const pool = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };
export const db = {}; export default {}; export const openai = {};
export const tageskostenTable = {}; export const goalsTable = {}; export const diaryTable = {}; export const approvals = {}; export const episodesTable = {};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
`);
const eintrag = join(dir, "e.ts");
const src = (f) => join(process.cwd(), "src/lib", f);
writeFileSync(eintrag, `
export * from "${src("lese-cache.ts")}";
export * from "${src("ai/ergebnis-ablage.ts")}";
export { verdichteWerkzeugErgebnisse } from "${src("ai/verdichten.ts")}";
export { vorpruefung, addReviewStep } from "${src("autonomy-review.ts")}";
export { reasoningEffort } from "${src("ai/model-client.ts")}";
`);
const out = join(dir, "t.mjs");
await build({
  entryPoints: [eintrag], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
  packages: "external",
  plugins: [{ name: "a", setup(b) {
    b.onResolve({ filter: /^@workspace\/lukas-core\/agent\/aktionsbuch$/ },
      () => ({ path: join(process.cwd(), "../../lib/lukas-core/src/agent/aktionsbuch.ts") }));
    b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({ path: attrappe }));
  } }],
});
const m = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, ok) => { if (!ok) { console.error(`FEHLER: ${was}`); fehler++; } };

// ── Lese-Cache ───────────────────────────────────────────────────────────
await m.mitErgebnisAblage(async () => {
  const t0 = 1_000_000;
  m.leseCacheLeeren();
  m.leseCacheMerke("fetch_url", { url: "https://a.example", offset: 0 }, "Seite A", t0);
  pruefe("gleiche Eingabe, andere Schlüsselreihenfolge: Treffer", m.leseCacheHole("fetch_url", { offset: 0, url: "https://a.example" }, t0 + 1000) === "Seite A");
  pruefe("andere Eingabe: kein Treffer", m.leseCacheHole("fetch_url", { url: "https://b.example" }, t0) === undefined);
  pruefe("nach 5 Minuten abgelaufen", m.leseCacheHole("fetch_url", { url: "https://a.example", offset: 0 }, t0 + 5 * 60_000 + 1) === undefined);
  m.leseCacheMerke("fetch_url", { url: "https://c.example" }, "Fehler: 503", t0);
  pruefe("Fehler werden nie gemerkt", m.leseCacheHole("fetch_url", { url: "https://c.example" }, t0) === undefined);
  m.leseCacheMerke("query_memory", { q: "x" }, "Erinnerung", t0);
  pruefe("Gedächtnis ist nicht cachebar (ändert sich durch Lukas selbst)", m.leseCacheHole("query_memory", { q: "x" }, t0) === undefined);
  pruefe("email_read ist nicht cachebar", !m.istCachebar("email_read") && !m.istCachebar("execute_command"));
  m.leseCacheMerke("github_read_path", { path: "README.md" }, "# Alt", t0);
  m.leseCacheLeeren();
  pruefe("Leeren (nach Wirkung) verwirft alles", m.leseCacheHole("github_read_path", { path: "README.md" }, t0) === undefined);
  for (let i = 0; i < 250; i++) m.leseCacheMerke("web_search", { q: String(i) }, "r" + i, t0);
  pruefe("höchstens 200 Einträge", m.leseCacheStand().eintraege === 200);
  pruefe("älteste fliegen zuerst raus", m.leseCacheHole("web_search", { q: "0" }, t0) === undefined && m.leseCacheHole("web_search", { q: "249" }, t0) === "r249");
  await m.mitErgebnisAblage(async () => {
    pruefe("kein Lesen aus dem übergeordneten Auftrag", m.leseCacheHole("web_search", { q: "249" }, t0) === undefined);
    m.leseCacheMerke("web_search", { q: "249" }, "child", t0);
  });
  pruefe("Kindauftrag ändert keine Elterndaten", m.leseCacheHole("web_search", { q: "249" }, t0) === "r249");
});
m.leseCacheMerke("web_search", { q: "no-scope" }, "forbidden");
pruefe("kein globaler Lese-Cache", m.leseCacheStand().eintraege === 0);


// ── Ergebnis per Referenz ────────────────────────────────────────────────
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
    pruefe("Kürzungshinweis nennt Referenz und offset", Boolean(ref));
    pruefe("Original im Verlauf bleibt vollständig", convo[1].content === lang);
    const teil = m.liesAusschnitt(ref, 1200, 10);
    pruefe("Ausschnitt ist mindestens 200 Zeichen und beginnt in der Mitte", /^\[e[0-9a-f]{32} Zeichen 1200–1400 von 7606; weiter mit offset 1400\]\nMITTE-/.test(teil));
    pruefe("Ende wird gemeldet", /; Ende\]/.test(m.liesAusschnitt(ref, 7500, 4000)));
    const v2 = m.verdichteWerkzeugErgebnisse(convo);
    pruefe("gleiche Kürzung ergibt gleiche Referenz (stabiler Präfix)", v2[1].content === text);
    pruefe("unbekannte Referenz sagt, was zu tun ist", /nicht \(mehr\) da/.test(m.liesAusschnitt("e0000000000", 0, 100)));
    pruefe("abgelaufene Referenz ist weg", /nicht \(mehr\) da/.test(m.liesAusschnitt(ref, 0, 100, Date.now() + 31 * 60_000)));
    const restricted = m.verdichteWerkzeugErgebnisse(convo, false);
    pruefe("kein unzulässiges Werkzeug im Kürzungshinweis", !restricted[1].content.includes("lies_ergebnis"));
    await m.mitErgebnisAblage(async () => {
      pruefe("Kindauftrag darf nicht aus Elternablage lesen", /nicht \(mehr\) da/.test(m.liesAusschnitt(ref, 0, 300)));
      pruefe("identische Texte erhalten eigene Referenzen", m.legeAb(lang) !== ref);
    });
    pruefe("äußere Ablage bleibt erhalten", m.liesAusschnitt(ref, 1200, 10).includes("MITTE-"));
  });
  const refs = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await Promise.all([0,1].map(i => m.mitErgebnisAblage(async () => {
    refs[i] = m.legeAb("fixture-" + i);
    if (refs[0] && refs[1]) release();
    await gate;
    pruefe("eigener paralleler Auftrag lesbar", m.liesAusschnitt(refs[i], 0, 200).includes("fixture-" + i));
    pruefe("fremder paralleler Auftrag gesperrt", !m.liesAusschnitt(refs[1-i], 0, 200).includes("fixture-"));
  })));
  let late;
  let wake;
  const closed = new Promise(resolve => { wake = resolve; });
  try {
    await m.mitErgebnisAblage(async () => {
      const key = m.legeAb("fixture-aborted");
      m.leseCacheMerke("web_search", { q: "fixture" }, "fixture-aborted");
      late = closed.then(() => {
        pruefe("Abbruch löscht auch für späte Rückrufe", !m.liesAusschnitt(key, 0, 200).includes("fixture-aborted"));
        pruefe("nach Abbruch keine neue Ablage", m.legeAb("late") === undefined);
        pruefe("kein Lesen nach Abbruch", !m.leseCacheHole("web_search", { q: "fixture" }));
        m.leseCacheMerke("web_search", { q: "late" }, "fixture");
        pruefe("kein Cache-Schreiben nach Abbruch", m.leseCacheStand().eintraege === 0);
      });
      throw new Error("controlled abort");
    });
  } catch (error) {
    if (error.message !== "controlled abort") throw error;
  }
  wake();
  await late;
  pruefe("ohne Auftrag keine Ablage", m.legeAb("test") === undefined);
  pruefe("nach Abschluss unlesbar", !m.liesAusschnitt(refs[0], 0, 200).includes("fixture-"));
}

// ── Deterministische Vorpruefung ─────────────────────────────────────────
{
  pruefe("nur Gefühle/Tagebuch: abgelehnt ohne Modell", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "write_diary", ok: true }]))?.pass === false);
  pruefe("leerer Beleg: abgelehnt", m.vorpruefung("[]")?.reviewer === "deterministisch");
  const alleKaputt = m.vorpruefung(JSON.stringify([{ tool: "fetch_url", ok: false }, { tool: "execute_command", ok: false }]));
  pruefe("alle Arbeitsschritte gescheitert: abgelehnt mit Anzahl", alleKaputt?.pass === false && /alle 2 Arbeitsschritte/.test(alleKaputt.hinweis));
  pruefe("ein erfolgreicher Arbeitsschritt: das Modell urteilt", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "github_read_path", ok: true }])) === null);
  pruefe("kaputter Beleg: das Modell urteilt (keine falsche Ablehnung)", m.vorpruefung("{kaputt") === null);
  const steps = [];
  for (let i=0;i<60;i++) m.addReviewStep(steps,{tool:"feel",ok:true});
  m.addReviewStep(steps,{tool:"read_file",ok:true,arguments:"private fixture",result:"private text"});
  pruefe("late completed work survives the evidence limit",steps.length===60 && m.vorpruefung(JSON.stringify(steps))===null);
  for (let i=0;i<65;i++) m.addReviewStep(steps,{tool:"write_file",ok:false});
  pruefe("later failures cannot erase the only successful work step",steps.length===60 && steps[0].tool==="read_file" && steps.at(-1).ok===false && !JSON.stringify(steps).includes("private"));
  m.addReviewStep(steps,{tool:"write_file",ok:true});
  pruefe("newest successful work can replace an old one",steps.length===60 && steps.at(-1).ok && steps.every(x=>x.tool==="write_file"));
  const g = m.vorpruefung("[]");
  pruefe("Ablehnung ohne Modell hat null Tokens", g.reason === "unsupported" && g.tokens === 0 && g.routine.length >= 2);
}

// ── Adaptive Denktiefe ───────────────────────────────────────────────────
{
  const r = (model, profile) => ({ model, profile, provider: "openai" });
  pruefe("Standard bleibt ohne Anhebung", m.reasoningEffort(r("gpt-5.5", "general")) === "low" && m.reasoningEffort(r("gpt-5.5", "code")) === "medium");
  pruefe("Anhebung auf high wirkt", m.reasoningEffort(r("gpt-5.5", "general"), "high") === "high");
  pruefe("Anhebung senkt nie", m.reasoningEffort(r("gpt-5.5", "code"), "low") === "medium");
  pruefe("xhigh wird auf dem OpenAI-Weg zu high (dort hoechste Stufe)", m.reasoningEffort(r("gpt-5.5", "general"), "xhigh") === "high");
  pruefe("Nicht-Reasoning-Modelle bekommen nie effort", m.reasoningEffort(r("gpt-4.1", "general"), "high") === undefined);
}

if (fehler) process.exit(1);
console.log("OK — Token-Sparen: Lese-Cache (TTL, Fehler nie, Wirkung leert), Ergebnis per Referenz, deterministische Vorprüfung, Denktiefe nur nach Fehlrunden angehoben.");
