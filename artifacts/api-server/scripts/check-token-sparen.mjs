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
export { vorpruefung } from "${src("autonomy-review.ts")}";
export { reasoningEffort } from "${src("ai/model-client.ts")}";
`);
const out = join(dir, "t.mjs");
await build({
  entryPoints: [eintrag], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
  packages: "external",
  plugins: [{ name: "a", setup(b) {
    b.onResolve({ filter: /^@workspace\/|(^|\/)logger$/ }, () => ({ path: attrappe }));
  } }],
});
const m = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, ok) => { if (!ok) { console.error(`FEHLER: ${was}`); fehler++; } };

// ── Lese-Cache ───────────────────────────────────────────────────────────
{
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
}

// ── Ergebnis per Referenz ────────────────────────────────────────────────
{
  const lang = "A".repeat(1200) + "MITTE-" + "B".repeat(6000) + "Z".repeat(400);
  const convo = [
    { role: "user", content: "x" },
    { role: "tool", tool_call_id: "1", content: lang },
    { role: "tool", tool_call_id: "2", content: "kurz" },
    { role: "tool", tool_call_id: "3", content: "kurz" },
  ];
  const v = m.verdichteWerkzeugErgebnisse(convo);
  const text = v[1].content;
  const ref = /lies_ergebnis\(\{ref:"(e[0-9a-f]{10})", offset:1200\}\)/.exec(text)?.[1];
  pruefe("Kürzungshinweis nennt Referenz und offset", Boolean(ref));
  pruefe("Original im Verlauf bleibt vollständig", convo[1].content === lang);
  const teil = m.liesAusschnitt(ref, 1200, 10);
  pruefe("Ausschnitt ist mindestens 200 Zeichen und beginnt in der Mitte", /^\[e[0-9a-f]{10} Zeichen 1200–1400 von 7606; weiter mit offset 1400\]\nMITTE-/.test(teil));
  pruefe("Ende wird gemeldet", /; Ende\]/.test(m.liesAusschnitt(ref, 7500, 4000)));
  const v2 = m.verdichteWerkzeugErgebnisse(convo);
  pruefe("gleiche Kürzung ergibt gleiche Referenz (stabiler Präfix)", v2[1].content === text);
  pruefe("unbekannte Referenz sagt, was zu tun ist", /nicht \(mehr\) da/.test(m.liesAusschnitt("e0000000000", 0, 100)));
  pruefe("abgelaufene Referenz ist weg", /nicht \(mehr\) da/.test(m.liesAusschnitt(ref, 0, 100, Date.now() + 31 * 60_000)));
}

// ── Deterministische Vorpruefung ─────────────────────────────────────────
{
  pruefe("nur Gefühle/Tagebuch: abgelehnt ohne Modell", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "write_diary", ok: true }]))?.pass === false);
  pruefe("leerer Beleg: abgelehnt", m.vorpruefung("[]")?.reviewer === "deterministisch");
  const alleKaputt = m.vorpruefung(JSON.stringify([{ tool: "fetch_url", ok: false }, { tool: "execute_command", ok: false }]));
  pruefe("alle Arbeitsschritte gescheitert: abgelehnt mit Anzahl", alleKaputt?.pass === false && /alle 2 Arbeitsschritte/.test(alleKaputt.hinweis));
  pruefe("ein erfolgreicher Arbeitsschritt: das Modell urteilt", m.vorpruefung(JSON.stringify([{ tool: "feel", ok: true }, { tool: "github_read_path", ok: true }])) === null);
  pruefe("kaputter Beleg: das Modell urteilt (keine falsche Ablehnung)", m.vorpruefung("{kaputt") === null);
  const g = m.vorpruefung("[]");
  pruefe("Urteil passt ins Prüfprotokoll", g.reason === "unsupported" && g.tokens === 0 && g.routine.length >= 2);
}

// ── Adaptive Denktiefe ───────────────────────────────────────────────────
{
  const r = (model, profile) => ({ model, profile, provider: "openai" });
  pruefe("Standard bleibt ohne Anhebung", m.reasoningEffort(r("gpt-5.5", "general")) === "low" && m.reasoningEffort(r("gpt-5.5", "code")) === "medium");
  pruefe("Anhebung auf high wirkt", m.reasoningEffort(r("gpt-5.5", "general"), "high") === "high");
  pruefe("Anhebung senkt nie", m.reasoningEffort(r("gpt-5.5", "code"), "low") === "medium");
  pruefe("Nicht-Reasoning-Modelle bekommen nie effort", m.reasoningEffort(r("gpt-4.1", "general"), "high") === undefined);
}

if (fehler) process.exit(1);
console.log("OK — Token-Sparen: Lese-Cache (TTL, Fehler nie, Wirkung leert), Ergebnis per Referenz, deterministische Vorprüfung, Denktiefe nur nach Fehlrunden angehoben.");
