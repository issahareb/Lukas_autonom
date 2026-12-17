// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Prueft den gezielten Zugriff aufs Gedaechtnis ueber den Graphen.
 *
 * Anlass: Jede Erinnerungsfrage las bisher 500 Erinnerungen, 300 Claims, 150
 * Episoden und bis zu 300 Chat-Zeilen und bewertete alles in JavaScript — ein
 * voller Durchlauf pro Nachricht, der mit jeder neuen Erinnerung teurer wird.
 * Gefragt ist das Gegenteil: beim genannten Ding einsteigen und von dort aus
 * weitergehen.
 *
 * Zwei Dinge muessen dafuer stimmen, und beide sind hier geprueft:
 *   1. Aus der Frage wird der RICHTIGE Einstieg gebildet — "Beispiel Studio"
 *      als ein Knoten, nicht "mein" oder "was".
 *   2. Der Lauf folgt Kanten in BEIDE Richtungen. "anna gruendete Beispiel
 *      Studio" verbindet dieselben zwei Knoten wie "beispiel_studio
 *      gegruendet_von anna" — wer nur ueber das Subjekt sucht, findet die
 *      halbe Nachbarschaft nicht.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Fest setzen, nicht nur als Vorgabe: auf dem Server steht hier das echte Projekt des Betreibers.
process.env.LUKAS_PROJEKTE = JSON.stringify([{ id: "marktbb", titel: "MarktBB Köln", domain: "marktbbkoeln.de", repository: "beispiel/Marktbbkoeln", aliases: ["marktbb", "markt bb", "marktbb köln", "markt bb köln", "marktbbkoeln", "marktbbkoeln.de", "www.marktbbkoeln.de", "beispiel/Marktbbkoeln", "github.com/beispiel/Marktbbkoeln"] }]);

const dir = mkdtempSync(join(process.cwd(), ".graph-check-"));
const out = join(dir, "graph.mjs");
const attrappe = join(dir, "attrappe.mjs");

// Nur so viel Attrappe, dass das Modul laedt: geprueft wird die reine Logik.
writeFileSync(
  attrappe,
  "export const db = new Proxy({}, { get: () => () => ({}) });\n" +
    "export const claimsTable = { value: {} }; export const memoriesTable = {};\n" +
    "export const episodesTable = {};\n" +
    "export const logger = { warn() {}, info() {}, error() {} };\n" +
    "export const and = () => ({}); export const eq = () => ({});\n" +
    "export const or = () => ({}); export const desc = () => ({});\n" +
    "export const inArray = () => ({});\n" +
    "export const sql = (...a) => ({ raw: a });\n",
);

await build({
  entryPoints: ["src/lib/memory-graph.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
});

const { entitaetskandidaten, laufeGraph, normEntitaet, graphKontext, verifiedNeighbour } = await import(out);

let fehler = 0;
const pruefe = (bedingung, text) => {
  if (!bedingung) {
    console.error("FEHLER — " + text);
    fehler++;
  }
};

// ── 1. Einstieg aus der Frage ──────────────────────────────────────────────
const frage = "Was weißt du über mein Unternehmen Beispiel Studio?";
const kandidaten = entitaetskandidaten(frage);

pruefe(
  kandidaten.includes("beispiel_studio"),
  'Die Wortfolge "Beispiel Studio" muss als ein Knoten entstehen, nicht als zwei',
);
pruefe(
  kandidaten.indexOf("beispiel_studio") < kandidaten.indexOf("beispiel"),
  "Die laengere Wortfolge muss vor der kuerzeren stehen — sonst landet der Einstieg auf dem allgemeineren Knoten",
);
for (const wort of ["was", "mein", "über", "du"]) {
  pruefe(!kandidaten.includes(wort), `Allerweltswort "${wort}" darf kein Einstieg werden`);
}

// ── 2. Lauf durch den Graphen ──────────────────────────────────────────────
const claim = (id, subject, predicate, value, extra = {}) => ({
  id,
  subject,
  predicate,
  value,
  confidence: 0.8,
  status: "unverified",
  episodeId: null,
  observedAt: new Date(),
  ...extra,
});

const claims = [
  claim(1, "beispiel_studio", "branche", "Marketing"),
  // Umgekehrte Richtung: der gesuchte Knoten steht hier im WERT.
  claim(2, "anna", "gruendete", "Beispiel Studio", { episodeId: 7 }),
  // Zweiter Schritt: haengt an anna, nicht am Einstieg.
  claim(3, "anna", "arbeitet_an", "StudyForge"),
  // Nachbar des Nachbarn — darf bei Tiefe 2 NICHT mehr auftauchen.
  claim(4, "studyforge", "nutzt", "React"),
  // Voellig unbeteiligt.
  claim(5, "moltbook", "ist", "Plattform"),
];

const tiefe1 = laufeGraph(["beispiel_studio"], claims, 1, 24);
const ids1 = tiefe1.kanten.map((k) => k.claim.id).sort();
pruefe(
  JSON.stringify(ids1) === JSON.stringify([1, 2]),
  `Schritt 1 muss genau die direkten Kanten liefern (beide Richtungen), war: ${JSON.stringify(ids1)}`,
);
pruefe(tiefe1.episodenIds.includes(7), "Die Episode der gefundenen Aussage muss mitkommen");

const tiefe2 = laufeGraph(["beispiel_studio"], claims, 2, 24);
const ids2 = tiefe2.kanten.map((k) => k.claim.id).sort();
pruefe(graphKontext(tiefe2.kanten.find(k => k.claim.id === 3), tiefe2) === undefined,
  "Andere Projekte desselben Eigentümers bekommen keinen künstlichen Projektbezug");
const beschreibung = laufeGraph(["marktbb"], [
  claim(301, "marktbb", "gehoert", "kunde_essen"),
  claim(302, "kunde_essen", "ist", "marktbetreiber"),
]);
pruefe(graphKontext(beschreibung.kanten.find(k => k.claim.id === 302), beschreibung)?.includes('marktbb → gehoert: "kunde_essen"'),
  "Klassifikation des Nachbarn behält die echte Verbindung zum Projekt");
pruefe(graphKontext(beschreibung.kanten[0], beschreibung) === undefined,
  "Direkte Treffer brauchen keinen indirekten Kontext");

const chain = (status, value, extra = {}) => {
  const graph = laufeGraph(["stern"], [
    claim(880,"stern","kunde","krone",{status}),
    claim(881,"krone","typ",value,{status:"verified",...extra}),
  ]);
  return verifiedNeighbour(graph.kanten[0], graph);
};
pruefe(chain("verified","Bäckerei")?.claim.id === 881,"Verifizierte Verbindung trägt die Quelle des Nachbarn");
pruefe(!chain("retracted","Bäckerei"),"Zurückgezogene Kante erweitert keinen Treffer");
pruefe(!chain("verified","MarktBB Köln"),"Andere Projektidentität wird nicht als Klassifikation übernommen");
pruefe(!chain("verified","Bäckerei",{sourceType:"moltbook"}),"Fremde Quelle wird nicht zum verifizierten Merkmal");
pruefe(!chain("verified","Bäckerei",{confidence:0.1}),"Niedriges Vertrauen bleibt getrennt");
pruefe(
  JSON.stringify(ids2) === JSON.stringify([1, 2, 3]),
  `Schritt 2 muss ueber anna auch dessen Aussage holen, aber nicht weiter, war: ${JSON.stringify(ids2)}`,
);
pruefe(
  !ids2.includes(5),
  "Ein unbeteiligter Knoten darf nie mitkommen — genau das ist der Unterschied zum Alles-Durchsuchen",
);
pruefe(
  !ids2.includes(4),
  "Tiefe 2 heisst zwei Schritte: der Nachbar des Nachbarn bleibt draussen",
);
pruefe(
  tiefe2.kanten.filter((k) => k.claim.id === 2).length === 1,
  "Eine Aussage, deren beide Seiten passen, darf nur einmal gezaehlt werden",
);
pruefe(
  tiefe2.kanten.find((k) => k.claim.id === 3)?.schritt === 2,
  "Der Abstand zum Einstieg muss stimmen, sonst laesst sich Nahes nicht hoeher gewichten",
);

// Existing subject/value variants must form one neighbourhood, without rewriting history.
const taxi = laufeGraph(["marktbb"], [
  claim(200, "markt_bb", "domain", "marktbbkoeln.de"),
  claim(201, "anna", "arbeitet_an", "Markt BB Köln"),
  claim(202, "beispiel/Marktbbkoeln", "branch", "main"),
  claim(203, "marktbot", "nutzt", "React"),
], 1, 24);
pruefe(JSON.stringify(taxi.kanten.map(k => k.claim.id)) === "[200,201,202]", "Projektaliase treffen beide Kantenrichtungen, MarktBot bleibt getrennt");
pruefe(entitaetskandidaten("Was ist bei https://marktbbkoeln.de los?")[0] === "marktbb", "Domain steigt am kanonischen Projekt ein");

// ── 3. Deckel ──────────────────────────────────────────────────────────────
const viele = Array.from({ length: 100 }, (_, i) => claim(100 + i, "beispiel_studio", "hat", "Ding" + i));
const gedeckelt = laufeGraph(["beispiel_studio"], viele, 2, 10);
pruefe(gedeckelt.kanten.length === 10, "Der Deckel muss halten — sonst kippt der Kontext wieder um");

// ── 4. Normalisierung passt zu memory-writer ───────────────────────────────
pruefe(normEntitaet("  Beispiel   Studio ") === "beispiel_studio", "Normalisierung muss zu upsertClaim passen");

rmSync(dir, { recursive: true, force: true });

if (fehler > 0) {
  console.error(`\n${fehler} Fehler im Graph-Gedächtnis.`);
  process.exit(1);
}
console.log(
  `OK — Graph-Gedächtnis: Einstieg trifft "beispiel_studio", Lauf folgt beiden Richtungen, Fremdes bleibt draußen.`,
);
