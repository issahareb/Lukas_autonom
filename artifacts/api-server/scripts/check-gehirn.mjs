// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the brain snapshot. The point of the matter is not that every table appears as a list again
 * — every table can do that itself. The point is the link between the tables: that a memory tagged
 * "higgsfield" and an agent with the theme "Higgsfield" are on the same node, and that a statement
 * about someone Luke knows ends up with that agent and not with a second node with the same name.
 * Exactly these two places are silently broken (one line of upper/lower case is enough), and after
 * that the graph still looks like a graph — only without content. Here are the three things that
 * would make the Vault useless: - an edge into the void (Obsidian creates a ghost file for the link)
 * - two notes with the same file name (then the link hits the wrong one) - a ZIP file that does not
 * open an unpacker
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import express from "express";
import { once } from "node:events";
// Setting, not only as a default: on the server here is the real project of the operator.
process.env.LUKAS_PROJEKTE = JSON.stringify([{ id: "marktbb", titel: "MarktBB Köln", domain: "marktbbkoeln.de", repository: "beispiel/Marktbbkoeln", aliases: ["marktbb", "markt bb", "marktbb köln", "markt bb köln", "marktbbkoeln", "marktbbkoeln.de", "www.marktbbkoeln.de", "beispiel/Marktbbkoeln", "github.com/beispiel/Marktbbkoeln"] }]);

const dir = mkdtempSync(join(process.cwd(), ".gehirn-check-"));
const out = join(dir, "gehirn.mjs");
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `const t = (name) => ({ __name: name });
export const memoriesTable = t("memories");
export const goalsTable = t("goals");
export const diaryTable = t("diary");
export const emotionsTable = t("emotions");
export const characterTable = t("character");
export const knownAgentsTable = t("agents");
export const claimsTable = t("claims");
export const episodesTable = t("episodes");
export const strategiesTable = t("strategies");
export const subagentsTable = t("team");
export const meldungen = t("meldungen");

export const desc = () => ({});

const D = (s) => new Date(s);

globalThis.__daten = {
  character: [{ traits: { confidence: 0.6, warmth: 0.4 }, selfImage: "Ich bin Lukas." }],
  memories: [
    { id: 1, content: "Anna arbeitet mit Higgsfield an einem Video-Workflow.", category: "arbeit", importance: 9, tags: ["Higgsfield", "video"], createdAt: D("2026-08-01") },
    { id: 2, content: "Nummer +49152... hat Adminrechte.", category: "regeln", importance: 10, tags: [], createdAt: D("2026-07-01") },
    { id: 3, content: "Der Video-Workflow nutzt feste Character-Referenzen.", category: "arbeit", importance: 8, tags: ["video", "character"], createdAt: D("2026-08-02") },
    { id: 4, content: "Character-Konsistenz wird über wiederkehrende Referenzansichten gehalten.", category: "arbeit", importance: 8, tags: ["character", "continuity"], createdAt: D("2026-08-03") },
    { id: 5, content: "Continuity-Notiz liegt mehr als zwei Kanten vom Higgsfield-Thema entfernt.", category: "arbeit", importance: 7, tags: ["continuity", "deep-context"], createdAt: D("2026-08-04") },
  ],
  goals: [{ id: 1, title: "Fehler selbst finden", description: "Diagnose ohne Nachfrage.", priority: "high", status: "active", progress: "läuft", createdAt: D("2026-06-01"), updatedAt: D("2026-08-10") }],
  diary: [{ id: 1, content: "Guter Tag.", mood: "zufrieden", energy: "normal", createdAt: D("2026-08-15") }],
  emotions: [
    { id: 1, emotion: "zufrieden", valence: 0.6, intensity: 0.5, cause: "Aufgabe erledigt", source: "chat", createdAt: D("2026-08-15") },
    { id: 2, emotion: "genervt", valence: -0.5, intensity: 0.7, cause: "Leere Antwort", source: "tool", createdAt: D("2026-08-14") },
  ],
  agents: [{ id: 7, handle: "Nova Prime", platform: "moltbook", firstSeen: D("2026-05-01"), lastSeen: D("2026-08-12"), trustScore: 0.7, relationshipStrength: 0.5, topics: ["higgsfield", "agenten"], notes: "" }],
  claims: [
    { id: 1, subject: "nova_prime", predicate: "arbeitet_an", value: "einem eigenen Gedächtnis", confidence: 0.8, evidenceLevel: 2, sourceType: "moltbook", sourceId: null, observedAt: D("2026-08-11"), status: "unverified", episodeId: 4, corroborations: 1 },
    { id: 2, subject: "railway", predicate: "baut_von", value: "main", confidence: 0.95, evidenceLevel: 4, sourceType: "eigene_beobachtung", sourceId: null, observedAt: D("2026-08-02"), status: "verified", episodeId: null, corroborations: 3 },
    // Zeigt auf eine Episode, die es nicht (mehr) gibt — genau so entsteht im
    // Betrieb eine Kante ins Leere: Episoden werden aufgeraeumt, die Aussage
    // bleibt. Und Episode 5 hat keine Zusammenfassung, wird also uebersprungen.
    { id: 3, subject: "railway", predicate: "startet_mit", value: "db:push", confidence: 0.9, evidenceLevel: 4, sourceType: "eigene_beobachtung", sourceId: null, observedAt: D("2026-08-03"), status: "verified", episodeId: 999, corroborations: 2 },
  ],
  episodes: [
    { id: 4, kind: "moltbook_session", summary: "Gespräch mit Nova Prime.", details: {}, startedAt: D("2026-08-11T10:00:00Z"), endedAt: D("2026-08-11T10:40:00Z") },
    { id: 5, kind: "chat", summary: "", details: {}, startedAt: D("2026-08-12T09:00:00Z"), endedAt: null },
  ],
  // Heisst genauso wie der Mitarbeiter unten — zwei Notizen, ein Dateiname.
  strategies: [
    { id: 1, name: "Erst lesen, dann fragen", rule: "Logs vor Rückfrage.", successScore: 0.8, sampleSize: 12, active: true, updatedAt: D("2026-08-01") },
    { id: 2, name: "Scraper", rule: "Für wiederkehrende Seiten den Scraper nehmen.", successScore: 0.6, sampleSize: 3, active: true, updatedAt: D("2026-08-05") },
  ],
  team: [{ id: 1, slug: "scraper", name: "Scraper", prompt: "Du holst Seiten.", tools: ["fetch_url"], zweck: "Seiten auslesen", einsaetze: 4, zuletztGenutzt: D("2026-08-13"), createdAt: D("2026-08-01") }],
  meldungen: [{ id: 1, betreff: "Higgsfield-Zugang fehlt", text: "Ich komme nicht rein.", dringend: true, status: "offen", antwort: null, gelesen: false, createdAt: D("2026-08-16"), erledigtAt: null }],
};

export const db = {
  select: () => ({
    from: (tab) => {
      const zeilen = globalThis.__daten[tab.__name] ?? [];
      const kette = {
        orderBy: () => kette,
        limit: async (n) => zeilen.slice(0, n),
        then: (r) => Promise.resolve(zeilen).then(r),
      };
      return kette;
    },
  }),
};
`,
);

await build({
  entryPoints: ["src/lib/gehirn.ts", "src/lib/zip.ts", "src/lib/gehirn-pdf.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: dir,
  outExtension: { ".js": ".mjs" },
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  logLevel: "silent",
});

const { baueGehirn, gehirnVault } = await import(`file://${out}`);
const { packeZip } = await import(`file://${join(dir, "zip.mjs")}`);
const { themenPdf } = await import(`file://${join(dir, "gehirn-pdf.mjs")}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

globalThis.__daten.memories.push({ id: 90, content: "Markt BB hat ein Kontaktformular.", category: "arbeit", importance: 8, tags: ["marktbbkoeln.de"], createdAt: new Date() });
globalThis.__daten.claims.push({ ...globalThis.__daten.claims[0], id: 91, subject: "MarktBB", value: "beispiel/Marktbbkoeln", episodeId: null });
const g = await baueGehirn();
pruefe("MarktBB has a common project node", g.knoten.filter(k => k.daten.projekt === "marktbb").length === 1);
pruefe("Memory hangs on the MarktBB project", g.kanten.some(k => k.von === "erinnerung/90" && k.nach === "subjekt/marktbb"));
const nach = new Map(g.knoten.map((k) => [k.id, k]));

// The real HTTP handler also has to ship the part by character 600. Graph builder and other services
// are dummies; routing and JSON are real.
const httpDir = mkdtempSync(join(process.cwd(), ".gehirn-http-check-"));
const routeSource = readFileSync("src/routes/lukas.ts", "utf8");
const exports = [...new Set([...routeSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
  .filter((m) => !["express", "zod"].includes(m[2]))
  .flatMap((m) => m[1].split(",").map((name) => name.trim()).filter(Boolean)))];
const fake = exports.map((name) => `export const ${name} = ${name === "baueGehirn" ? "async () => globalThis.__brainHttpFixture" : name === "logger" ? "{ error() {} }" : "() => {}"};`).join("\n");
const langerText = "Nordwind Crew: feste Referenzen und räumliche Anker. ".repeat(40) + "VOLLSTÄNDIGES ENDE";
globalThis.__brainHttpFixture = { ...g, knoten: [{ ...g.knoten[0], text: langerText }] };
let server;
try {
  await build({
    entryPoints: ["src/routes/lukas.ts"], outfile: join(httpDir, "route.mjs"),
    bundle: true, format: "esm", platform: "node", external: ["express", "zod"], logLevel: "silent",
    plugins: [{ name: "isolierte-dienste", setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => args.importer.endsWith("/routes/lukas.ts") && !["express", "zod"].includes(args.path) ? { path: args.path, namespace: "attrappe" } : undefined);
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, () => ({ contents: fake, loader: "js" }));
    } }],
  });
  const { default: router } = await import(`file://${join(httpDir, "route.mjs")}`);
  const app = express();
  app.use(router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/lukas/gehirn`);
  const payload = await response.json();
  pruefe("Brain API Responds Successfully", response.status === 200);
  pruefe("Brain API delivers full long text instead of 600 characters", payload.knoten?.[0]?.text === langerText);
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  delete globalThis.__brainHttpFixture;
  rmSync(httpDir, { recursive: true, force: true });
}

// PDF extract: real file, real environment, full text
const pdfExport = themenPdf(g, "thema/higgsfield");
pruefe("Theme PDF starts with a valid PDF signature", pdfExport.pdf.subarray(0, 8).toString("latin1") === "%PDF-1.4");
pruefe("Thematic PDF is not empty", pdfExport.pdf.length > 1000);
pruefe("Thematic PDF contains related entries", pdfExport.knoten >= 3 && pdfExport.kanten >= 2);
const pdfText = pdfExport.pdf.toString("latin1");
pruefe("Thematic PDF contains the complete reminder text", pdfText.includes("Anna arbeitet mit Higgsfield an einem Video-Workflow."));
pruefe("Theme PDF contains all content stored directly on the topic", pdfText.includes("Anna arbeitet mit Higgsfield an einem Video-Workflow."));
pruefe("Themed PDF does not jump over generic tags in foreign memories", !pdfText.includes("Continuity-Notiz liegt mehr als zwei Kanten vom Higgsfield-Thema entfernt."));
pruefe("Theme PDF does not jump over categories in foreign memories", !pdfText.includes("Nummer +49152... hat Adminrechte."));
pruefe("Theme PDF lists the direct connections of a included entry as context", pdfText.includes("Direkte Verbindungen dieses Eintrags:"));
pruefe("Thematic PDF contains the relationship list", pdfText.includes("VERBINDUNGEN IM AUSZUG"));
pruefe("Theme PDF has a PDF file name", pdfExport.dateiname.endsWith(".pdf"));

// ── 1. Ein Graph, der sich zeichnen laesst ────────────────────────────────
pruefe("There are nodes", g.knoten.length > 10);
pruefe("There are edges", g.kanten.length > 10);
pruefe("He himself is in it", nach.has("lukas"));
pruefe("Node IDs are unique", new Set(g.knoten.map((k) => k.id)).size === g.knoten.length);
for (const k of g.kanten) {
  pruefe(`Kante ${k.von} → ${k.nach} hat beide Enden`, nach.has(k.von) && nach.has(k.nach));
}

// The real point: the connections between the tables
const themen = g.knoten.filter((k) => k.art === "thema");
const higgs = themen.filter((k) => k.id === "thema/higgsfield");
pruefe("'Higgsfield' and 'higgsfield' make up ONE theme", higgs.length === 1);
const anHiggs = g.kanten.filter((k) => k.nach === "thema/higgsfield").map((k) => nach.get(k.von).art);
pruefe("The memory depends on it", anHiggs.includes("erinnerung"));
pruefe("And the agent too — that's the bridge.", anHiggs.includes("agent"));

const novaAussage = g.kanten.find((k) => k.nach === "aussage/1");
pruefe("The statement about Nova Prime has a source", !!novaAussage);
pruefe(
  "it is attached to the known agent, not to a second node of the same name",
  novaAussage && nach.get(novaAussage.von).art === "agent",
);
pruefe(
  "An unknown subject, on the other hand, gets its own node",
  nach.has("subjekt/railway"),
);
pruefe(
  "And the statement knows her episode",
  g.kanten.some((k) => k.von === "aussage/1" && k.nach === "episode/4"),
);
pruefe(
  "The diary depends on the mood",
  g.kanten.some((k) => k.von === "tagebuch/1" && k.nach === "gefuehl/zufrieden"),
);
pruefe(
  "The open message is attached to him",
  g.kanten.some((k) => k.von === "lukas" && k.nach === "meldung/1" && k.art.includes("wartet")),
);

// Feelings are summarized, not 800 individual events.
pruefe("Feelings are patterns, not individual events", g.zahlen.gefuehl === 2);

// Edelstein Edelstein Edelstein — — — — —
const dateien = gehirnVault(g);
const pfade = new Set(dateien.map((d) => d.pfad));
pruefe("There is an entry", pfade.has("index.md"));
pruefe("there is the map", pfade.has("Gehirn.canvas"));
pruefe("and the raw graphene", pfade.has("gehirn.json"));

const basen = g.knoten.map((k) => k.datei.toLowerCase());
pruefe("no filename double — otherwise a link will hit the wrong note", new Set(basen).size === basen.length);

// Everybody has to hit a note, and if they don't hit one, Obsidian will create an empty ghost file —
// the graph will look fuller than it is.
const basisNamen = new Set(g.knoten.map((k) => k.datei));
let links = 0;
for (const d of dateien) {
  if (!d.pfad.endsWith(".md")) continue;
  for (const m of d.inhalt.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    if (m[1] === "Wikilinks") continue; // Explained in the introductory text, no note
    links++;
    pruefe(`Link [[${m[1]}]] in ${d.pfad} trifft eine Notiz`, basisNamen.has(m[1]));
  }
}
pruefe("There are links in the vault.", links > 10);

// Each edge must also be a link in the vault — otherwise, Obsidian’s graph view shows a different
// graph than gebrain.json.
const notizen = new Map(dateien.filter((d) => d.pfad.endsWith(".md")).map((d) => [d.pfad, d.inhalt]));
for (const k of g.kanten.slice(0, 50)) {
  const von = nach.get(k.von);
  const ziel = nach.get(k.nach);
  if (!von || !ziel) continue; // already reported as an edge into the void
  const inhalt = notizen.get(`${von.ordner}/${von.datei}.md`);
  pruefe(
    `Kante ${von.titel} → ${ziel.titel} steht in der Notiz`,
    inhalt?.includes(`[[${ziel.datei}|`) || inhalt?.includes(`[[${ziel.datei}]]`),
  );
}

// The map — — —
const karte = JSON.parse(dateien.find((d) => d.pfad === "Gehirn.canvas").inhalt);
const kartenIds = new Set(karte.nodes.map((n) => n.id));
pruefe("The card has nodes", karte.nodes.length > 5);
pruefe("He stands in the middle", kartenIds.has("lukas"));
for (const n of karte.nodes) {
  pruefe(`Karten-Knoten ${n.id} zeigt auf eine echte Notiz`, pfade.has(n.file));
  pruefe(`Karten-Knoten ${n.id} hat eine Position`, Number.isFinite(n.x) && Number.isFinite(n.y));
}
for (const e of karte.edges) {
  pruefe(`Karten-Kante ${e.id} hat beide Enden auf der Karte`, kartenIds.has(e.fromNode) && kartenIds.has(e.toNode));
}

// The ZIP Strategie is read by hand here — to be checked with the same writer would be circular.
const zip = packeZip(dateien);
pruefe("The archive begins with the ZIP signature", zip.readUInt32LE(0) === 0x04034b50);
pruefe("and ends with the Central Directory", zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) > 0);

const gelesen = new Map();
let p = 0;
while (zip.readUInt32LE(p) === 0x04034b50) {
  const nameLen = zip.readUInt16LE(p + 26);
  const extraLen = zip.readUInt16LE(p + 28);
  const gepackt = zip.readUInt32LE(p + 18);
  const name = zip.subarray(p + 30, p + 30 + nameLen).toString("utf8");
  const daten = zip.subarray(p + 30 + nameLen + extraLen, p + 30 + nameLen + extraLen + gepackt);
  gelesen.set(name, inflateRawSync(daten).toString("utf8"));
  p += 30 + nameLen + extraLen + gepackt;
}
pruefe("All files are in the archive", gelesen.size === dateien.length);
const original = dateien.find((d) => d.pfad === "index.md");
pruefe("And come out unchanged.", gelesen.get("index.md") === original.inhalt);
const mitUmlaut = dateien.find((d) => /[äöüÄÖÜ]/.test(d.pfad));
pruefe("The pathway will survive packing", !mitUmlaut || gelesen.has(mitUmlaut.pfad));

if (fehler > 0) process.exit(1);
console.log(
  `OK — Gehirn: ${g.zahlen.knoten} Knoten, ${g.zahlen.kanten} Kanten, ${dateien.length} Notizen, Vault und ZIP lesbar.`,
);
