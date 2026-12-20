// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Checks the targeted access to the property via the graph. Reason: Each reminder question read 500
 * reminders, 300 claims, 150 episodes, and up to 300 chat lines, and rated everything in JavaScript
 * — one full run-through per message, which gets more expensive with each new reminder. The question
 * is the opposite: get in on the said thing and go on from there. Two things must vote for it, and
 * both are tested here: 1. From the question is formed the RIGHT entry — "example Studio" as a knot,
 * not "my" or "what". The run follows edges in BOTH directions. "anna founde example studio"
 * connects the same two nodes as "example_studio founde_of anna" — who searches only about the
 * subject, does not find half the neighborhood.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Setting, not only as a default: on the server here is the real project of the operator.
process.env.LUKAS_PROJEKTE = JSON.stringify([{ id: "marktbb", titel: "MarktBB Köln", domain: "marktbbkoeln.de", repository: "beispiel/Marktbbkoeln", aliases: ["marktbb", "markt bb", "marktbb köln", "markt bb köln", "marktbbkoeln", "marktbbkoeln.de", "www.marktbbkoeln.de", "beispiel/Marktbbkoeln", "github.com/beispiel/Marktbbkoeln"] }]);

const dir = mkdtempSync(join(process.cwd(), ".graph-check-"));
const out = join(dir, "graph.mjs");
const mock = join(dir, "attrappe.mjs");

// Only so much dummy that the module loads: the pure logic is checked.
writeFileSync(
  mock,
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
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock }));
      },
    },
  ],
});

const { entitaetskandidaten: entityCandidates, laufeGraph: runGraph, normEntitaet: normEntity, graphKontext: graphContext, verifiedNeighbour } = await import(out);

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
  }
};

// First entry to the question Strategie Edelstein konzept ÷ —
const question = "Was weißt du über mein Unternehmen Beispiel Studio?";
const candidates = entityCandidates(question);

check(
  candidates.includes("beispiel_studio"),
  'Die Wortfolge "Beispiel Studio" muss als ein Knoten entstehen, nicht als zwei',
);
check(
  candidates.indexOf("beispiel_studio") < candidates.indexOf("beispiel"),
  "Die laengere Wortfolge muss vor der kuerzeren stehen — sonst landet der Einstieg auf dem allgemeineren Knoten",
);
for (const wort of ["was", "mein", "über", "du"]) {
  check(!candidates.includes(wort), `Allerweltswort "${wort}" darf kein Einstieg werden`);
}

// Strategie Fähigkeiten Strategie Edelstein — — • • –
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
  // Reverse direction: the node you are looking for is in VALUE here.
  claim(2, "anna", "gruendete", "Beispiel Studio", { episodeId: 7 }),
  // Second step: hang on anna, not at the beginning.
  claim(3, "anna", "arbeitet_an", "StudyForge"),
  // Neighbor of neighbor — must NOT show up at depth 2.
  claim(4, "studyforge", "nutzt", "React"),
  // Completely uninvolved.
  claim(5, "moltbook", "ist", "Plattform"),
];

const depth1 = runGraph(["beispiel_studio"], claims, 1, 24);
const ids1 = depth1.kanten.map((k) => k.claim.id).sort();
check(
  JSON.stringify(ids1) === JSON.stringify([1, 2]),
  `Schritt 1 muss genau die direkten Kanten liefern (beide Richtungen), war: ${JSON.stringify(ids1)}`,
);
check(depth1.episodenIds.includes(7), "Die Episode der gefundenen Aussage muss mitkommen");

const depth2 = runGraph(["beispiel_studio"], claims, 2, 24);
const ids2 = depth2.kanten.map((k) => k.claim.id).sort();
check(graphContext(depth2.kanten.find(k => k.claim.id === 3), depth2) === undefined,
  "Andere Projekte desselben Eigentümers bekommen keinen künstlichen Projektbezug");
const description = runGraph(["marktbb"], [
  claim(301, "marktbb", "gehoert", "kunde_essen"),
  claim(302, "kunde_essen", "ist", "marktbetreiber"),
]);
check(graphContext(description.kanten.find(k => k.claim.id === 302), description)?.includes('marktbb → gehoert: "kunde_essen"'),
  "Klassifikation des Nachbarn behält die echte Verbindung zum Projekt");
check(graphContext(description.kanten[0], description) === undefined,
  "Direkte Treffer brauchen keinen indirekten Kontext");

const chain = (status, value, extra = {}) => {
  const graph = runGraph(["stern"], [
    claim(880,"stern","kunde","krone",{status}),
    claim(881,"krone","typ",value,{status:"verified",...extra}),
  ]);
  return verifiedNeighbour(graph.kanten[0], graph);
};
check(chain("verified","Bäckerei")?.claim.id === 881,"Verifizierte Verbindung trägt die Quelle des Nachbarn");
check(!chain("retracted","Bäckerei"),"Zurückgezogene Kante erweitert keinen Treffer");
check(!chain("verified","MarktBB Köln"),"Andere Projektidentität wird nicht als Klassifikation übernommen");
check(!chain("verified","Bäckerei",{sourceType:"moltbook"}),"Fremde Quelle wird nicht zum verifizierten Merkmal");
check(!chain("verified","Bäckerei",{confidence:0.1}),"Niedriges Vertrauen bleibt getrennt");
check(
  JSON.stringify(ids2) === JSON.stringify([1, 2, 3]),
  `Schritt 2 muss ueber anna auch dessen Aussage holen, aber nicht weiter, war: ${JSON.stringify(ids2)}`,
);
check(
  !ids2.includes(5),
  "Ein unbeteiligter Knoten darf nie mitkommen — genau das ist der Unterschied zum Alles-Durchsuchen",
);
check(
  !ids2.includes(4),
  "Tiefe 2 heisst zwei Schritte: der Nachbar des Nachbarn bleibt draussen",
);
check(
  depth2.kanten.filter((k) => k.claim.id === 2).length === 1,
  "Eine Aussage, deren beide Seiten passen, darf nur einmal gezaehlt werden",
);
check(
  depth2.kanten.find((k) => k.claim.id === 3)?.schritt === 2,
  "Der Abstand zum Einstieg muss stimmen, sonst laesst sich Nahes nicht hoeher gewichten",
);

// Existing subject/value variants must form one neighbourhood, without rewriting history.
const taxi = runGraph(["marktbb"], [
  claim(200, "markt_bb", "domain", "marktbbkoeln.de"),
  claim(201, "anna", "arbeitet_an", "Markt BB Köln"),
  claim(202, "beispiel/Marktbbkoeln", "branch", "main"),
  claim(203, "marktbot", "nutzt", "React"),
], 1, 24);
check(JSON.stringify(taxi.kanten.map(k => k.claim.id)) === "[200,201,202]", "Projektaliase treffen beide Kantenrichtungen, MarktBot bleibt getrennt");
check(entityCandidates("Was ist bei https://marktbbkoeln.de los?")[0] === "marktbb", "Domain steigt am kanonischen Projekt ein");

// 3. Covers ++ ++ — —
const many = Array.from({ length: 100 }, (_, i) => claim(100 + i, "beispiel_studio", "hat", "Ding" + i));
const capped = runGraph(["beispiel_studio"], many, 2, 10);
check(capped.kanten.length === 10, "Der Deckel muss halten — sonst kippt der Kontext wieder um");

// 4. normalization fits memory-writer • —
check(normEntity("  Beispiel   Studio ") === "beispiel_studio", "Normalisierung muss zu upsertClaim passen");

rmSync(dir, { recursive: true, force: true });

if (errorValue > 0) {
  console.error(`\n${errorValue} Fehler im Graph-Gedächtnis.`);
  process.exit(1);
}
console.log(
  "OK — Graph memory: Entry meets \"example_studio\", running follows both directions, strange remains outside.",
);
