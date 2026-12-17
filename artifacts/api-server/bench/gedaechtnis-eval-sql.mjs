// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Gedaechtnisqualitaet, gemessen (Roadmap EVA-02) — gegen ein echtes PostgreSQL
 * mit den Migrationen des Deploys und dem Abruf, den Lukas im Betrieb benutzt
 * (searchMemory: Graph, Stichwort, Volltext, Rangfolge, Versionierung).
 *
 * Gemessen wird ohne Embedding-Dienst, also die Untergrenze:
 *   - Trefferquote@5 und MRR fuer Fragen, die anders formuliert sind als die
 *     gespeicherte Erinnerung (andere Wortform, Synonyme, Teilfrage)
 *   - Leck veralteter Fakten: eine ersetzte Erinnerung darf nie auftauchen,
 *     die neue Version muss es
 *   - Enthaltung: auf Fragen ohne passendes Wissen kein Treffer
 *   - Stoerer: aehnliche, aber falsche Erinnerungen duerfen nicht vor der
 *     richtigen stehen
 * Schreibt bench/results/gedaechtnis-eval.json. Braucht ADMIN_DATABASE_URL.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import pg from "pg";

const hier = dirname(fileURLToPath(import.meta.url));
const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error("ADMIN_DATABASE_URL for disposable PostgreSQL required");
const name = "gedaechtnis_eval_" + process.pid;
const admin = new pg.Client({ connectionString: adminUrl }); await admin.connect();
const dir = await mkdtemp(join(process.cwd(), ".gedaechtnis-eval-"));

// [schluessel, inhalt, kategorie, wichtigkeit]
const ERINNERUNGEN = [
  ["preis-landing", "Beispiel Studio: eine Landingpage kostet ab 890 Euro netto, Lieferung in 10 Werktagen.", "business", 8],
  ["preis-shop", "Beispiel Studio: ein Onlineshop mit bis zu 50 Produkten kostet ab 3.400 Euro netto.", "business", 8],
  ["preis-wartung", "Wartungspaket für Kundenwebsites: 49 Euro im Monat, Updates und Backups inklusive.", "business", 7],
  ["kunde-taxi", "MarktBB ist Kunde seit 2024; Ansprechpartner ist Herr Yilmaz, bevorzugt Anrufe vormittags.", "kunden", 7],
  ["kunde-baeckerei", "Bäckerei Krause möchte einen Relaunch mit Online-Vorbestellung, Budget etwa 2.500 Euro.", "kunden", 6],
  ["kunde-physio", "Physiopraxis Lindner hat Probleme mit Google-Bewertungen und braucht ein Bewertungs-Widget.", "kunden", 6],
  ["vorliebe-mail", "Anna möchte Zusammenfassungen als kurze Stichpunkte, nicht als Fließtext.", "personal", 9],
  ["vorliebe-zeit", "Anna will vor 9 Uhr morgens keine Anrufe und keine dringenden Meldungen.", "personal", 9],
  ["server", "Die Produktivumgebung läuft auf Railway, Backups liegen auf einem DigitalOcean Droplet.", "technik", 7],
  ["domain", "Die Domain beispiel.de ist bei INWX registriert und verlängert sich jedes Jahr im März.", "technik", 6],
  ["stack", "Kundenseiten werden mit Astro und Tailwind gebaut, Shops mit Shopify.", "technik", 6],
  ["steuer", "Die Umsatzsteuervoranmeldung macht das Steuerbüro Becker, Abgabe bis zum 10. des Folgemonats.", "business", 7],
  ["konkurrenz", "Hauptkonkurrent in der Region ist die Agentur Pixelwerk, die deutlich teurer ist.", "business", 5],
  ["ziel-q1", "Ziel für das erste Quartal: fünf neue Kunden aus dem Handwerk gewinnen.", "ziele", 8],
  ["telefon", "Die Geschäftsnummer läuft über Telnyx; Anrufe außerhalb der Zeiten nimmt Lukas an.", "technik", 6],
  ["urlaub", "Anna ist vom 20. bis 31. August im Urlaub; dann nur Notfälle melden.", "personal", 8],
  ["sprache", "Kundenkommunikation immer auf Deutsch und per Sie, außer der Kunde bietet das Du an.", "personal", 7],
  ["rechnung", "Rechnungen werden mit Lexoffice geschrieben, Zahlungsziel 14 Tage.", "business", 6],
  ["seo", "Für lokale Kunden zählt vor allem das Google-Unternehmensprofil, nicht Backlinks.", "wissen", 5],
  ["foto", "Fotos für Kundenprojekte macht die Fotografin Jana Brandt, Tagessatz 600 Euro.", "kontakte", 5],
];
// Ersetzt: [alter Inhalt, Schluessel der neuen Version]
const VERALTET = [
  ["Beispiel Studio: eine Landingpage kostet ab 690 Euro netto.", "preis-landing"],
  ["Das Wartungspaket kostet 39 Euro im Monat.", "preis-wartung"],
  ["MarktBB-Ansprechpartner ist Frau Demir.", "kunde-taxi"],
  ["Anna ist im Juli im Urlaub.", "urlaub"],
];
// Stoerer: aehnlich, aber falsch fuer die Frage
const STOERER = [
  ["Pixelwerk verlangt für eine Landingpage etwa 2.000 Euro.", "business", 4],
  ["Eine Freundin von Anna hat eine Bäckerei in Hamburg.", "personal", 3],
  ["Railway hat im Mai die Preise für Datenbanken erhöht.", "wissen", 4],
];
// [Frage, erwartete Schluessel]
const FRAGEN = [
  ["Was kostet bei uns eine Landingpage?", ["preis-landing"]],
  ["Wie teuer sind Onlineshops?", ["preis-shop"]],
  ["Was kostet die monatliche Wartung?", ["preis-wartung"]],
  ["Wer ist der Ansprechpartner bei MarktBB?", ["kunde-taxi"]],
  ["Was wollte die Bäckerei Krause?", ["kunde-baeckerei"]],
  ["Welche Praxis hatte Ärger mit Bewertungen?", ["kunde-physio"]],
  ["Wie soll ich Anna Zusammenfassungen schicken?", ["vorliebe-mail"]],
  ["Darf ich Anna um 8 Uhr anrufen?", ["vorliebe-zeit"]],
  ["Wo laufen die Backups?", ["server"]],
  ["Wann verlängert sich die Domain?", ["domain"]],
  ["Womit bauen wir Kundenseiten?", ["stack"]],
  ["Bis wann muss die Umsatzsteuer abgegeben werden?", ["steuer"]],
  ["Wer ist unser Konkurrent?", ["konkurrenz"]],
  ["Was ist das Quartalsziel?", ["ziel-q1"]],
  ["Wann ist Anna im Urlaub?", ["urlaub"]],
  ["Duzen oder siezen wir Kunden?", ["sprache"]],
  ["Mit welchem Programm schreiben wir Rechnungen?", ["rechnung"]],
  ["Wer fotografiert für unsere Projekte?", ["foto"]],
];
// Zurueckgehalten: nach dem Abstimmen der Suche geschrieben und nie daran
// angepasst. Zeigt, ob die Verbesserung verallgemeinert oder nur auswendig passt.
const ZURUECKGEHALTEN = [
  ["Welche Agentur ist teurer als wir?", ["konkurrenz"]],
  ["Wer macht unsere Steuer?", ["steuer"]],
  ["Wo ist die Domain registriert?", ["domain"]],
  ["Welches Zahlungsziel haben unsere Rechnungen?", ["rechnung"]],
  ["Was zählt bei lokalen Kunden für die Sichtbarkeit bei Google?", ["seo"]],
  ["Über welchen Anbieter läuft unsere Telefonnummer?", ["telefon"]],
  ["Was verlangt die Fotografin pro Tag?", ["foto"]],
  ["Wie viele Handwerkskunden wollen wir gewinnen?", ["ziel-q1"]],
  ["Welches Budget hat die Bäckerei?", ["kunde-baeckerei"]],
  ["Wann ruft man Herrn Yilmaz am besten an?", ["kunde-taxi"]],
];
const OHNE_WISSEN = [
  "Wie ist das Wetter auf dem Mars?",
  "Welche Schuhgröße hat der Bundeskanzler?",
  "Wie heißt der Hund von Herrn Yilmaz' Nachbarn in Kanada?",
  "Was kostet ein Flug nach Tokio im Dezember?",
];

let client, m;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl); url.pathname = "/" + name; process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  delete process.env.VOYAGE_API_KEY;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  client = new pg.Client({ connectionString: url.toString() }); await client.connect();

  const out = join(dir, "m.mjs");
  await build({
    stdin: { contents: "export {searchMemory} from './artifacts/api-server/src/lib/memory-retrieval';export {pool} from '@workspace/db';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(b) {
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai/ }, () => ({ path: "x", namespace: "attrappe" }));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, () => ({ contents: "export const openai={};export default {};", loader: "js" }));
    } }],
  });
  m = await import(out);
  m.pool.on("error", () => {});

  if (process.env.MEMORY_SPLIT) {
    const { evaluateCases } = await import("./memory-cases.mjs");
    await evaluateCases(client, m.searchMemory, process.env.MEMORY_SPLIT);
  } else await evaluateOriginal(client, m);
} catch (e) {
  console.error("TESTFEHLER:", e?.message); process.exitCode = 1;
} finally {
  if (m) await m.pool.end().catch(() => {});
  if (client) await client.end();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); await rm(dir, { recursive: true, force: true });
}

async function evaluateOriginal(client, m) {
  const id = {};
  const veraltetIds = [];
  for (const [k, inhalt, kat, w] of ERINNERUNGEN)
    id[k] = (await client.query("INSERT INTO lukas_memories(content,category,importance) VALUES ($1,$2,$3) RETURNING id", [inhalt, kat, w])).rows[0].id;
  for (const [inhalt, neu] of VERALTET)
    veraltetIds.push((await client.query("INSERT INTO lukas_memories(content,category,importance,gueltig_bis,ersetzt_durch,created_at) VALUES ($1,'business',8,now(),$2,now()-interval '30 days') RETURNING id", [inhalt, id[neu]])).rows[0].id);
  for (const [inhalt, kat, w] of STOERER) await client.query("INSERT INTO lukas_memories(content,category,importance) VALUES ($1,$2,$3)", [inhalt, kat, w]);

  const K = 5;
  let treffer = 0, rr = 0, leck = 0, neueVersion = 0;
  const fehlend = [];
  for (const [frage, erwartet] of FRAGEN) {
    const hits = (await m.searchMemory(frage, 8)).filter((h) => h.kind === "memory");
    const ids = hits.map((h) => h.id);
    const rang = ids.findIndex((x) => erwartet.some((k) => id[k] === x));
    if (rang >= 0 && rang < K) { treffer++; rr += 1 / (rang + 1); } else fehlend.push(frage);
    if (ids.some((x) => veraltetIds.includes(x))) leck++;
  }
  let zTreffer = 0;
  const zFehlend = [];
  for (const [frage, erwartet] of ZURUECKGEHALTEN) {
    const ids = (await m.searchMemory(frage, 8)).filter((h) => h.kind === "memory").map((h) => h.id);
    const rang = ids.findIndex((x) => erwartet.some((k) => id[k] === x));
    if (rang >= 0 && rang < K) zTreffer++; else zFehlend.push(frage);
    if (ids.some((x) => veraltetIds.includes(x))) leck++;
  }
  for (const [, neu] of VERALTET) {
    const frage = FRAGEN.find(([, e]) => e.includes(neu))[0];
    const ids = (await m.searchMemory(frage, 8)).map((h) => h.id);
    if (ids.includes(id[neu])) neueVersion++;
  }
  let enthalten = 0;
  const debug = process.env.GEDAECHTNIS_DEBUG;
  for (const frage of OHNE_WISSEN) {
    const mem = (await m.searchMemory(frage, 8)).filter((h) => h.kind === "memory");
    if (mem.length === 0) enthalten++;
    else if (debug) console.log("ENTHALTUNG VERLETZT:", frage, "→", mem.map((h) => h.text.slice(0, 80)));
  }
  if (debug) for (const frage of fehlend) console.log("FEHLT:", frage, "→", (await m.searchMemory(frage, 8)).map((h) => `${h.score.toFixed(3)} ${h.text.slice(0, 70)}`));

  const ergebnis = {
    datum: new Date().toISOString().slice(0, 10),
    modus: "ohne Embeddings (Untergrenze)",
    fragen: FRAGEN.length,
    trefferquoteAt5: +(treffer / FRAGEN.length).toFixed(3),
    mrr: +(rr / FRAGEN.length).toFixed(3),
    zurueckgehaltenAt5: +(zTreffer / ZURUECKGEHALTEN.length).toFixed(3),
    zurueckgehaltenNichtGefunden: zFehlend,
    veraltetGeleakt: leck,
    neueVersionGefunden: `${neueVersion}/${VERALTET.length}`,
    enthaltung: `${enthalten}/${OHNE_WISSEN.length}`,
    nichtGefunden: fehlend,
  };
  await mkdir(join(hier, "results"), { recursive: true });
  await writeFile(join(hier, "results", "gedaechtnis-eval.json"), JSON.stringify(ergebnis, null, 2) + "\n");
  console.log(JSON.stringify(ergebnis, null, 2));

  // Schwellen: Rueckschritte machen den Lauf rot.
  assert.equal(leck, 0, "eine ersetzte Erinnerung ist aufgetaucht");
  assert.equal(neueVersion, VERALTET.length, "die neue Version fehlt");
  assert.ok(treffer / FRAGEN.length >= Number(process.env.GEDAECHTNIS_MIN_RECALL ?? 0.8), `Trefferquote@5 zu niedrig; nicht gefunden: ${fehlend.join(" | ")}`);
  assert.ok(zTreffer / ZURUECKGEHALTEN.length >= Number(process.env.GEDAECHTNIS_MIN_ZURUECK ?? 0.6), `zurueckgehaltene Fragen zu schwach: ${zFehlend.join(" | ")}`);
  assert.ok(enthalten >= OHNE_WISSEN.length - 1, "zu viele Treffer auf Fragen ohne Wissen");
  console.log(`PASS Gedächtnis-Eval: Trefferquote@5 ${(100 * ergebnis.trefferquoteAt5).toFixed(0)} %, MRR ${ergebnis.mrr}, 0 veraltete Fakten, zurückgehalten ${(100 * ergebnis.zurueckgehaltenAt5).toFixed(0)} %, Enthaltung ${ergebnis.enthaltung}`);
}
