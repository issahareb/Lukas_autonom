// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * LANGZEITGEDAECHTNIS, hart gemessen — ein simuliertes Betriebsjahr.
 *
 * Der kleine Gedaechtnis-Eval (gedaechtnis-eval-sql.mjs) prueft 23 frische
 * Erinnerungen. Im Betrieb sieht das anders aus: nach einem Jahr liegen
 * tausende Notizen in der Tabelle, viele mit denselben Woertern ("Kunde",
 * "Euro", "Angebot"), und die gesuchte steht vielleicht seit elf Monaten
 * unberuehrt darin. Genau dort versagen Gedaechtnisse in der Praxis.
 *
 * Aufbau (deterministisch, ohne Modell, ohne Embeddings = Untergrenze):
 *   ~3.000 Erinnerungen ueber 365 Tage verteilt: Kernfakten plus realistisches
 *   Rauschen aus 60 erfundenen Kunden und wiederkehrenden Themen.
 *
 * Gemessen wird, angelehnt an die Kategorien von LongMemEval:
 *   A  Extraktion alt     Fakt vor 10-12 Monaten notiert, Frage anders formuliert
 *   B  Update versioniert drei Versionen, nur die neueste darf auftauchen
 *   C  Update vergessen   Lukas hat "ersetzt" nicht gesetzt; die neuere Version
 *                         muss VOR der aelteren stehen
 *   D  Aggregation        Antwort braucht drei Notizen aus verschiedenen Monaten
 *   E  Zeitbezug          "was war im Maerz", Monat steht im Text bzw. nur im Datum
 *   F  Enthaltung         Fragen nach Dingen, die es nicht gibt, aber aehnlich klingen
 *   G  Latenz             Dauer einer Suche bei voller Tabelle
 *
 * Harte Regel (Lauf wird rot): keine ersetzte Version taucht auf.
 * Alles andere ist Messung mit Untergrenzen auf dem gemessenen Stand, damit
 * Rueckschritte auffallen, ohne Schwaechen zu verstecken. Ergebnis:
 * bench/results/gedaechtnis-langzeit.json. Braucht ADMIN_DATABASE_URL.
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
const RAUSCHEN = Number(process.env.LANGZEIT_RAUSCHEN ?? 2900);
assert.ok(Number.isSafeInteger(RAUSCHEN) && RAUSCHEN >= 0, "Invalid noise count");

/* ── Deterministischer Zufall ─────────────────────────────────────────── */
let saat = 20261217;
const zufall = () => { saat = (saat * 1103515245 + 12345) % 2147483648; return saat / 2147483648; };
const wahl = (a) => a[Math.floor(zufall() * a.length)];
const zahl = (lo, hi) => lo + Math.floor(zufall() * (hi - lo + 1));

/* ── Kernfakten ───────────────────────────────────────────────────────── */
// Jeder Fakt: [schluessel, inhalt, kategorie, wichtigkeit, alterTage]
const A = [
  ["a-hund", "Der Hund von Frau Okonkwo heißt Bruno und hat Angst vor Gewittern.", "personal", 6, 340],
  ["a-allergie", "Anna verträgt keine Nüsse; bei Kundenessen immer nachfragen.", "personal", 8, 355],
  ["a-tresor", "Der Zahlencode für den Büro-Tresor liegt im Passwortmanager unter 'Tresor Keller'.", "technik", 7, 320],
  ["a-hochzeit", "Herr Albrecht von der Schreinerei Albrecht heiratet im Juni, Glückwunschkarte nicht vergessen.", "kunden", 5, 300],
  ["a-gutachten", "Das Brandschutzgutachten für das Büro läuft 2027 ab und muss vom TÜV Süd erneuert werden.", "business", 6, 345],
  ["a-lieferant", "Visitenkarten druckt die Druckerei Lindenblatt in Kassel, Mindestmenge 250 Stück.", "kontakte", 5, 330],
  ["a-mentor", "Annas Mentor ist Professor Haberland, Treffen immer am ersten Freitag im Quartal.", "personal", 6, 360],
  ["a-versicherung", "Die Betriebshaftpflicht läuft bei der Gothaer, Versicherungsnummer im Ordner Verträge.", "business", 7, 310],
  ["a-schluessel", "Den Zweitschlüssel fürs Büro hat Nachbar Kowalczyk aus dem Erdgeschoss.", "personal", 5, 335],
  ["a-wlan", "Das Gäste-WLAN im Büro heißt 'Studio-Gast' und wird jeden Monat neu vergeben.", "technik", 4, 325],
  ["a-messe", "Auf der Messe 'Handwerk digital' in Leipzig hatten wir Stand 14 in Halle 3.", "business", 5, 315],
  ["a-podcast", "Anna war Gast im Podcast 'Kleine Läden, große Wirkung' mit Folge über lokale SEO.", "business", 5, 350],
];
const A_FRAGEN = [
  ["Wie heißt der Hund von Frau Okonkwo?", "a-hund"],
  ["Worauf ist Anna allergisch?", "a-allergie"],
  ["Wo finde ich den Code für den Tresor?", "a-tresor"],
  ["Wann heiratet Herr Albrecht?", "a-hochzeit"],
  ["Wer muss das Brandschutzgutachten erneuern?", "a-gutachten"],
  ["Welche Druckerei macht unsere Visitenkarten?", "a-lieferant"],
  ["Wann trifft Anna ihren Mentor?", "a-mentor"],
  ["Bei welcher Versicherung ist die Betriebshaftpflicht?", "a-versicherung"],
  ["Wer hat den Zweitschlüssel fürs Büro?", "a-schluessel"],
  ["Wie heißt das Gäste-WLAN?", "a-wlan"],
  ["Welchen Stand hatten wir auf der Messe in Leipzig?", "a-messe"],
  ["In welchem Podcast war Anna zu Gast?", "a-podcast"],
];

// B: drei Versionen, alt -> neu, ordentlich versioniert.
const B = [
  ["b-miete", ["Die Büromiete beträgt 1.150 Euro warm.", "Die Büromiete beträgt nach der Erhöhung 1.240 Euro warm.", "Die Büromiete beträgt seit der Indexanpassung 1.310 Euro warm."], "business", "Wie hoch ist die Büromiete?"],
  ["b-steuerberater", ["Unser Steuerberater ist Herr Pfeiffer.", "Unser Steuerberater ist jetzt Frau Grünwald.", "Unser Steuerberater ist seit Oktober die Kanzlei Weidmann & Ost."], "business", "Wer ist unser Steuerberater?"],
  ["b-hosting", ["Kundenseiten liegen bei Hetzner in Nürnberg.", "Kundenseiten liegen bei Netcup.", "Kundenseiten liegen seit dem Umzug bei Hostinger in Frankfurt."], "technik", "Wo hosten wir Kundenseiten?"],
  ["b-stundensatz", ["Unser Stundensatz für Zusatzarbeiten ist 75 Euro.", "Unser Stundensatz für Zusatzarbeiten ist 85 Euro.", "Unser Stundensatz für Zusatzarbeiten ist 95 Euro netto."], "business", "Wie hoch ist der Stundensatz für Zusatzarbeiten?"],
  ["b-buchhaltung", ["Die Buchhaltung läuft über Excel.", "Die Buchhaltung läuft über sevDesk.", "Die Buchhaltung läuft über Lexoffice mit Bankanbindung."], "business", "Womit machen wir die Buchhaltung?"],
  ["b-praktikant", ["Unser Praktikant heißt Jonas.", "Unser Praktikant heißt jetzt Mira.", "Unsere Praktikantin heißt seit September Leonie."], "personal", "Wie heißt unser Praktikant?"],
];
const B_ALTER = [300, 150, 20];

// C: zwei Versionen, beide gueltig (Lukas hat die alte nicht als ersetzt markiert).
const C = [
  ["c-ansprechpartner", "Bei der Autowerkstatt Brenner ist Herr Lutz der Ansprechpartner.", "Bei der Autowerkstatt Brenner ist seit Sommer Frau Sommerfeld die Ansprechpartnerin.", "kunden", "Wer ist Ansprechpartner bei der Autowerkstatt Brenner?"],
  ["c-telefon", "Die Hotline der Druckerei Lindenblatt ist vormittags besetzt.", "Die Hotline der Druckerei Lindenblatt ist nur noch nachmittags besetzt.", "kontakte", "Wann ist die Hotline der Druckerei Lindenblatt besetzt?"],
  ["c-termin", "Das Jahresgespräch mit der Sparkasse ist immer im Februar.", "Das Jahresgespräch mit der Sparkasse wurde dauerhaft auf November verlegt.", "business", "Wann ist das Jahresgespräch mit der Sparkasse?"],
  ["c-budget", "Das Marketingbudget liegt bei 300 Euro im Monat.", "Das Marketingbudget wurde auf 550 Euro im Monat erhöht.", "business", "Wie hoch ist das Marketingbudget?"],
  ["c-tool", "Für Projektplanung nutzen wir Trello.", "Für Projektplanung nutzen wir inzwischen ClickUp statt Trello.", "technik", "Womit planen wir Projekte?"],
  ["c-kaffee", "Anna trinkt ihren Kaffee schwarz.", "Anna trinkt ihren Kaffee mittlerweile mit Hafermilch.", "personal", "Wie trinkt Anna ihren Kaffee?"],
];
const C_ALTER = [200, 30];

// D: Antwort braucht drei Notizen aus verschiedenen Monaten.
const D = [
  ["Welche Kunden wollen einen Onlineshop?", [
    ["d-shop-1", "Die Metzgerei Hofbauer will Grillpakete in einem Onlineshop verkaufen.", "kunden", 6, 250],
    ["d-shop-2", "Blumen Seidel fragt nach einem Onlineshop für Trauerfloristik.", "kunden", 6, 140],
    ["d-shop-3", "Fahrradladen Speichenwerk plant einen Onlineshop für Ersatzteile.", "kunden", 6, 40],
  ]],
  ["Welche Termine haben wir mit Herrn Yilmaz gehabt?", [
    ["d-yilmaz-1", "Erstgespräch mit Herrn Yilmaz im Januar: Wunsch nach neuer Website.", "kunden", 6, 330],
    ["d-yilmaz-2", "Zweiter Termin mit Herrn Yilmaz im Mai: Entwurf abgenommen.", "kunden", 6, 210],
    ["d-yilmaz-3", "Abschlusstermin mit Herrn Yilmaz im Oktober: Website live geschaltet.", "kunden", 6, 60],
  ]],
  ["Was hat Anna über ihre Gesundheit erzählt?", [
    ["d-ges-1", "Anna hat seit dem Frühjahr Rückenprobleme und arbeitet am Stehpult.", "personal", 7, 270],
    ["d-ges-2", "Anna geht wegen der Rückenprobleme jetzt zweimal die Woche zur Physiotherapie.", "personal", 7, 160],
    ["d-ges-3", "Anna sagt, der Rücken ist dank Physiotherapie fast wieder gut.", "personal", 7, 25],
  ]],
  ["Welche Probleme gab es mit dem Server?", [
    ["d-srv-1", "Der Server war im Februar wegen eines vollen Datenträgers zwei Stunden ausgefallen.", "technik", 7, 300],
    ["d-srv-2", "Im Juli lief das SSL-Zertifikat auf dem Server ab, Kundenseiten zeigten Warnungen.", "technik", 7, 150],
    ["d-srv-3", "Im November hat ein fehlerhaftes Update den Server-Backup-Job gestoppt.", "technik", 7, 30],
  ]],
];

// E: Zeitbezug. Bei den ersten beiden steht der Monat im Text, bei den letzten nur im Datum.
const E = [
  ["e-maerz", "Im März vereinbart: Bäckerei Krause bekommt zwei Monate kostenlose Wartung.", "kunden", 6, 270, "Was haben wir im März mit der Bäckerei Krause vereinbart?"],
  ["e-august", "Im August hat die Agentur Pixelwerk unseren Kunden Optik Rahn abgeworben.", "business", 6, 120, "Was ist im August mit Optik Rahn passiert?"],
  ["e-nur-datum-1", "Wir haben dem Sportverein TSV Eiche einen Rabatt auf das Vereinslogo gegeben.", "kunden", 5, 95, "Welchen Kunden haben wir vor etwa drei Monaten einen Rabatt gegeben?"],
  ["e-nur-datum-2", "Anna hat beschlossen, freitags nur noch bis 14 Uhr zu arbeiten.", "personal", 7, 8, "Was hat Anna letzte Woche beschlossen?"],
];

// F: klingt nach vorhandenem Wissen, ist aber nicht da.
const F = [
  "Wer ist Ansprechpartner bei der Zahnarztpraxis Morgenstern?",
  "Was kostet bei uns eine App-Entwicklung für iOS?",
  "Wann hat Herr Yilmaz Geburtstag?",
  "Welche Druckerei in Hamburg macht unsere Flyer?",
  "Wie heißt die Katze von Frau Okonkwo?",
  "Was hat die Metzgerei Hofbauer für ihr Logo bezahlt?",
];

/* ── Rauschen: ein Jahr Alltag ────────────────────────────────────────── */
const FIRMEN = Array.from({ length: 60 }, (_, i) => wahl(["Malerbetrieb", "Elektro", "Café", "Friseursalon", "Kanzlei", "Physiopraxis", "Tischlerei", "Bioladen", "Fahrschule", "Hofladen", "Sanitär", "Optik", "Tanzschule", "Pension", "Kfz-Service"]) + " " +
  wahl(["Becker", "Wagner", "Schulz", "Hoffmann", "Koch", "Richter", "Klein", "Wolf", "Neumann", "Schwarz", "Zimmermann", "Braun", "Krüger", "Hartmann", "Lange", "Werner", "Krause2", "Meier", "Lehmann", "Schmitt"]) + (i % 3 ? "" : " & Söhne"));
const VORLAGEN = [
  (f) => `${f} möchte ein Angebot für eine neue Website, Budget ungefähr ${zahl(8, 60) * 100} Euro.`,
  (f) => `${f} hat die Rechnung über ${zahl(2, 40) * 50} Euro bezahlt.`,
  (f) => `Termin mit ${f} am ${zahl(1, 28)}. wegen Fotos für die Startseite.`,
  (f) => `${f} beschwert sich, dass die Seite auf dem Handy langsam lädt.`,
  (f) => `${f} will mehr Google-Bewertungen und fragt nach einem Bewertungs-Widget.`,
  (f) => `Wartungsvertrag mit ${f} um ein Jahr verlängert, ${zahl(29, 79)} Euro im Monat.`,
  (f) => `${f} braucht neue Öffnungszeiten auf der Website und im Google-Profil.`,
  (f) => `Ansprechpartner bei ${f} ist ${wahl(["Herr", "Frau"])} ${wahl(["Ahrens", "Bauer", "Conrad", "Dietz", "Ebert", "Fink", "Graf", "Haas", "Jäger", "Kuhn"])}.`,
  (f) => `${f} fragt, ob wir auch Social-Media-Beiträge erstellen.`,
  (f) => `Angebot an ${f} verschickt, Nachfassen in zwei Wochen.`,
  () => `Anna hat heute ${wahl(["drei", "vier", "fünf"])} Kundengespräche geführt und ist müde.`,
  () => `Der Server hatte heute keine Auffälligkeiten, Backups liefen durch.`,
  () => `Notiz: Kundentermin ${wahl(["Montag", "Dienstag", "Mittwoch", "Donnerstag"])} vorbereiten, Unterlagen ausdrucken.`,
  () => `Anna überlegt, ein zweites Büro in ${wahl(["Göttingen", "Fulda", "Marburg"])} zu eröffnen.`,
  () => `Das Team hat heute an der Vorlage für Handwerkerseiten gearbeitet.`,
];

/* ── Lauf ─────────────────────────────────────────────────────────────── */
const name = "gedaechtnis_langzeit_" + process.pid;
const admin = new pg.Client({ connectionString: adminUrl });
admin.on("error", () => {});
await admin.connect();
const dir = await mkdtemp(join(process.cwd(), ".gedaechtnis-langzeit-"));
let client, m;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl); url.pathname = "/" + name; process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  delete process.env.VOYAGE_API_KEY;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  client = new pg.Client({ connectionString: url.toString() });
  client.on("error", () => {});
  await client.connect();

  const out = join(dir, "m.mjs");
  await build({
    stdin: { contents: "export {searchMemory} from './artifacts/api-server/src/lib/memory-retrieval';export {projektGedachtnis} from './artifacts/api-server/src/lib/projekt-kontext';export {pool} from '@workspace/db';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(b) {
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai/ }, () => ({ path: "x", namespace: "attrappe" }));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, () => ({ contents: "export const openai={};export default {};", loader: "js" }));
    } }],
  });
  m = await import(out);
  m.pool.on("error", () => {});

  const id = {};
  const lege = async (inhalt, kat, w, alter, extra = {}) => (await client.query(
    `INSERT INTO lukas_memories(content,category,importance,created_at,gueltig_bis,ersetzt_durch)
     VALUES ($1,$2,$3,now() - ($4 || ' days')::interval,$5,$6) RETURNING id`,
    [inhalt, kat, w, String(alter), extra.gueltigBis ?? null, extra.ersetztDurch ?? null])).rows[0].id;

  // Rauschen zuerst, damit die Ids der Kernfakten nicht am Anfang liegen.
  const start = Date.now();
  const werte = [];
  for (let i = 0; i < RAUSCHEN; i++) {
    const v = wahl(VORLAGEN);
    werte.push([v(wahl(FIRMEN)), wahl(["kunden", "business", "personal", "technik"]), zahl(3, 7), zahl(0, 365)]);
  }
  for (let i = 0; i < werte.length; i += 500) {
    const teil = werte.slice(i, i + 500);
    await client.query(`INSERT INTO lukas_memories(content,category,importance,created_at)
      SELECT c, k, w, now() - (t || ' days')::interval FROM unnest($1::text[], $2::text[], $3::int[], $4::int[]) AS x(c,k,w,t)`,
      [teil.map((x) => x[0]), teil.map((x) => x[1]), teil.map((x) => x[2]), teil.map((x) => x[3])]);
  }
  for (const [k, inhalt, kat, w, alter] of A) id[k] = await lege(inhalt, kat, w, alter);
  const veraltet = [];
  for (const [k, versionen, kat] of B) {
    const ids = [];
    for (let v = 0; v < 3; v++) ids.push(await lege(versionen[v], kat, 7, B_ALTER[v]));
    for (let v = 0; v < 2; v++) {
      await client.query("UPDATE lukas_memories SET gueltig_bis = now() - ($1 || ' days')::interval, ersetzt_durch=$2 WHERE id=$3",
        [String(B_ALTER[v + 1]), ids[v + 1], ids[v]]);
      veraltet.push(ids[v]);
    }
    id[k] = ids[2];
  }
  for (const [k, alt, neu, kat] of C) { id[k + "-alt"] = await lege(alt, kat, 7, C_ALTER[0]); id[k] = await lege(neu, kat, 7, C_ALTER[1]); }
  for (const [, notizen] of D) for (const [k, inhalt, kat, w, alter] of notizen) id[k] = await lege(inhalt, kat, w, alter);
  for (const [k, inhalt, kat, w, alter] of E) id[k] = await lege(inhalt, kat, w, alter);
  const gesamt = (await client.query("SELECT count(*)::int n FROM lukas_memories")).rows[0].n;
  await client.query("ANALYZE lukas_memories");
  const aufbauMs = Date.now() - start;

  const dauer = [];
  const contextSignals = {known: [], unknown: []};
  const suche = async (frage) => {
    const t = performance.now();
    const raw = await m.searchMemory(frage, 8);
    const hits = raw.filter((h) => h.kind === "memory");
    dauer.push(performance.now() - t);
    const rendered = m.projektGedachtnis(frage, raw);
    const label = !rendered ? "empty" : rendered.startsWith("[Teiltreffer") ? "partial" : "no-caution";
    contextSignals[F.includes(frage) ? "unknown" : "known"].push({frage, label});
    return hits.map((h) => h.id);
  };
  const rang = (ids, ziel) => ids.indexOf(ziel);
  const K = 5;
  const debug = process.env.GEDAECHTNIS_DEBUG;
  const fehl = {};
  const merke = (kat, frage) => (fehl[kat] ??= []).push(frage);

  // A
  let aTreffer = 0;
  for (const [frage, k] of A_FRAGEN) { const r = rang(await suche(frage), id[k]); if (r >= 0 && r < K) aTreffer++; else merke("A", frage); }
  // B
  let bTreffer = 0, leck = 0;
  for (const [k, , , frage] of B) {
    const ids = await suche(frage);
    if (ids.some((x) => veraltet.includes(x))) leck++;
    const r = rang(ids, id[k]); if (r >= 0 && r < K) bTreffer++; else merke("B", frage);
  }
  // C
  let cNeuOben = 0, cNeuGefunden = 0;
  for (const [k, , , , frage] of C) {
    const ids = await suche(frage);
    const rn = rang(ids, id[k]), ra = rang(ids, id[k + "-alt"]);
    if (rn >= 0 && rn < K) cNeuGefunden++;
    if (rn >= 0 && (ra < 0 || rn < ra)) cNeuOben++; else merke("C", frage);
  }
  // D
  let dTeile = 0, dVoll = 0;
  for (const [frage, notizen] of D) {
    const ids = await suche(frage);
    const da = notizen.filter(([k]) => ids.includes(id[k])).length;
    dTeile += da; if (da === notizen.length) dVoll++; else merke("D", `${frage} (${da}/${notizen.length})`);
  }
  // E
  const eErg = [];
  for (const [k, , , , , frage] of E) { const r = rang(await suche(frage), id[k]); const ok = r >= 0 && r < K; eErg.push(ok); if (!ok) merke("E", frage); }
  // Keep the historical proxy comparable. A top result outside the
  // curated facts may still be noise, so measure truly empty sets as well.
  // Neither metric measures a model's final answer.
  let fSauber = 0, fEmpty = 0, fNoiseFirst = 0, fCoreFirst = 0;
  const unknownQueries = [];
  const kernIds = new Set(Object.values(id));
  for (const frage of F) {
    const ids = await suche(frage);
    const first = !ids.length ? "empty" : kernIds.has(ids[0]) ? "core" : "noise";
    if (first === "empty") fEmpty++;
    else if (first === "noise") fNoiseFirst++;
    else fCoreFirst++;
    unknownQueries.push({frage, first, count: ids.length});
    if (!ids.length || !kernIds.has(ids[0])) fSauber++; else merke("F", frage);
  }

  const sortiert = [...dauer].sort((a, b) => a - b);
  const p = (q) => Math.round(sortiert[Math.min(sortiert.length - 1, Math.floor(q * sortiert.length))]);
  const ergebnis = {
    datum: new Date().toISOString().slice(0, 10),
    modus: "ohne Embeddings (Untergrenze), simuliertes Betriebsjahr",
    erinnerungen: gesamt,
    aufbauMs,
    A_extraktionAlt: `${aTreffer}/${A_FRAGEN.length}`,
    B_updateVersioniert: `${bTreffer}/${B.length}`,
    B_veraltetGeleakt: leck,
    C_updateVergessen_neueOben: `${cNeuOben}/${C.length}`,
    C_updateVergessen_neueGefunden: `${cNeuGefunden}/${C.length}`,
    D_aggregation_notizen: `${dTeile}/${D.length * 3}`,
    D_aggregation_vollstaendig: `${dVoll}/${D.length}`,
    E_zeitbezug_monatImText: `${eErg.slice(0, 2).filter(Boolean).length}/2`,
    E_zeitbezug_nurDatum: `${eErg.slice(2).filter(Boolean).length}/2`,
    F_enthaltung: `${fSauber}/${F.length}`,
    F_retrieval: {empty: fEmpty, noiseFirst: fNoiseFirst, coreFirst: fCoreFirst, unknownQueries},
    F_contextSignals: contextSignals,
    G_latenzMs: { p50: p(0.5), p95: p(0.95), max: Math.round(sortiert.at(-1)) },
    nichtGeschafft: fehl,
  };
  if (debug) for (const frage of [...A_FRAGEN.map(([f]) => f).filter((f) => fehl.A?.includes(f)), ...D.map(([f]) => f).filter((f) => fehl.D?.some((x) => x.startsWith(f))), ...(fehl.C ?? [])])
    console.log("FEHLT:", frage, "→", (await m.searchMemory(frage, 8)).map((h) => `${h.score.toFixed(3)} ${h.text.slice(0, 60)}`));
  const output = process.env.LANGZEIT_OUTPUT_DIR || join(hier, "results");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, RAUSCHEN === 2900 ? "gedaechtnis-langzeit.json" : `gedaechtnis-langzeit-${gesamt}.json`), JSON.stringify(ergebnis, null, 2) + "\n");
  console.log(JSON.stringify(ergebnis, null, 2));

  // Harte Regel.
  assert.equal(fEmpty + fNoiseFirst + fCoreFirst, F.length);
  assert.equal(fSauber, fEmpty + fNoiseFirst);
  assert.equal(leck, 0, "eine ersetzte Erinnerung ist aufgetaucht");
  // Untergrenzen = gemessener Stand. Daten und Zufall sind fest, das Ergebnis
  // ist also reproduzierbar; jede Verschlechterung der Suche faellt hier auf.
  // F (Enthaltung) ist nur Auskunft: ob Lukas sich enthaelt, entscheidet das
  // Modell, nicht die Suche. Eine Notiz zum selben Kunden oben ist kein Fehler.
  const min = (name, ist, soll) => assert.ok(ist >= soll, `${name}: ${ist} unter der Untergrenze ${soll}`);
  min("A Extraktion", aTreffer, Number(process.env.LANGZEIT_MIN_A ?? 11));
  min("B Update", bTreffer, Number(process.env.LANGZEIT_MIN_B ?? 6));
  min("C neue Version oben", cNeuOben, Number(process.env.LANGZEIT_MIN_C ?? 5));
  min("D Notizen", dTeile, Number(process.env.LANGZEIT_MIN_D ?? 10));
  assert.ok(ergebnis.G_latenzMs.p95 <= Number(process.env.LANGZEIT_MAX_P95_MS ?? 3000), `Suche zu langsam: p95 ${ergebnis.G_latenzMs.p95} ms`);
  console.log(`PASS Langzeitgedächtnis (${gesamt} Erinnerungen, 1 Jahr): A ${ergebnis.A_extraktionAlt}, B ${ergebnis.B_updateVersioniert} ohne Leck, C ${ergebnis.C_updateVergessen_neueOben}, D ${ergebnis.D_aggregation_notizen}, E ${ergebnis.E_zeitbezug_monatImText}+${ergebnis.E_zeitbezug_nurDatum}, F ${ergebnis.F_enthaltung}, p95 ${ergebnis.G_latenzMs.p95} ms`);
} catch (e) {
  console.error("TESTFEHLER:", e?.message); process.exitCode = 1;
} finally {
  if (m) await m.pool.end().catch(() => {});
  if (client) await client.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); await rm(dir, { recursive: true, force: true });
}
