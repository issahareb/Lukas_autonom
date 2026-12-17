// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Einrichtung, Firmenwissen, Erinnerungsimport, Sicherung und Zielbilanz gegen
 * ein echtes PostgreSQL — ueber die echten HTTP-Routen.
 *
 * Das Zuruecksetzen loescht echte Daten. Deshalb wird hier nicht nur geprueft,
 * dass es loescht, sondern vor allem, was es NICHT anfassen darf: Telefon-
 * anfragen, Profilname, Firmenwissen, Verbrauchsbelege. Und dass ein Export
 * davor alles enthaelt, was danach wieder eingelesen werden kann — ohne
 * Geheimnisse (MCP-Tokens).
 *
 * Braucht ADMIN_DATABASE_URL.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import pg from "pg";

const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error("ADMIN_DATABASE_URL for disposable PostgreSQL required");
const name = "einrichtung_" + process.pid;
const admin = new pg.Client({ connectionString: adminUrl }); await admin.connect();
const dir = await mkdtemp(join(process.cwd(), ".einrichtung-sql-"));
let server, m, db;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl); url.pathname = "/" + name; process.env.DATABASE_URL = url.toString();
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  process.env.LUKAS_OWNER_NAME = "";
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TELNYX_API_KEY;

  // Modell und Webabruf sind Attrappen; gesteuert ueber globalThis.__modell.
  const out = join(dir, "e.mjs");
  await build({
    stdin: {
      contents: [
        "export { default as router } from './artifacts/api-server/src/routes/einrichtung';",
        "export * from './artifacts/api-server/src/lib/ziel-bilanz';",
        "export { mitVerbrauchsAuftrag } from './artifacts/api-server/src/lib/verbrauch-auftrag';",
        "export { profilJetzt, betreiberName } from './artifacts/api-server/src/lib/betreiber';",
        "export { pool } from '@workspace/db';",
        "export { default as express } from 'express';",
      ].join("\n"),
      resolveDir: process.cwd(),
    },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "attrappen", setup(x) {
      x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      x.onResolve({ filter: /\/ai\/model-client$|\/web-lesen$|\/logger$/ }, (a) => ({ path: a.path, namespace: "attrappe" }));
      x.onLoad({ filter: /model-client$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "export async function callLukasModel(){ const f=globalThis.__modell; if(!f) throw new Error('kein Modell'); return { content: f() }; }" }));
      x.onLoad({ filter: /web-lesen$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "export async function fetchUrl(u){ globalThis.__abgerufen=u; return 'Wir bauen Websites.\\n\\nPakete ab 990 Euro.'; } export async function browsePage(){ return ''; }" }));
      x.onLoad({ filter: /logger$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "const n=()=>{}; export const logger={info:n,warn:n,error:n,debug:n,child(){return logger}};" }));
    } }],
  });
  m = await import(out);
  // Wie abschied.ts im echten Server: Ein Fehler auf einer ruhenden Verbindung
  // (hier: DROP DATABASE ... WITH (FORCE) beim Aufraeumen) darf den Prozess
  // nicht beenden. Ohne Handler schlug die Pruefung gelegentlich nach "OK" fehl.
  m.pool.on("error", () => {});
  const app = m.express();
  app.use(m.express.json());
  app.use("/api", m.router);
  server = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const basis = `http://127.0.0.1:${server.address().port}/api`;
  const rufe = async (methode, pfad, body) => {
    const r = await fetch(basis + pfad, { method: methode, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: r.status, json, kopf: r.headers };
  };
  db = new pg.Client({ connectionString: process.env.DATABASE_URL }); db.on("error", () => {}); await db.connect();
  const anzahl = async (t) => (await db.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;

  // 1. Frische Installation: nicht eingerichtet, Urheber fest, kein Telefon.
  let r = await rufe("GET", "/lukas/einrichtung");
  assert.equal(r.status, 200);
  assert.equal(r.json.eingerichtet, false);
  assert.equal(r.json.urheber.name, "Issa Hareb");
  assert.equal(r.json.telefon.eingerichtet, false, "ohne eigene Zugangsdaten kein Telefon");
  assert.equal(r.kopf.get("cache-control"), "no-store");

  // 2. Abschliessen braucht einen Namen; eingerichtet kommt nicht ueber PUT.
  assert.equal((await rufe("POST", "/lukas/einrichtung/abschliessen", {})).status, 400);
  r = await rufe("PUT", "/lukas/profil", { name: "  Anna\u0007 Beispiel ", art: "hacker", eingerichtet: true, firma: "Beispiel Studio" });
  assert.equal(r.status, 200);
  assert.equal(r.json.profil.name, "Anna Beispiel", "Steuerzeichen und Raender entfernt");
  assert.equal(r.json.profil.art, null, "unbekannte Art wird verworfen");
  assert.equal(r.json.profil.eingerichtet, false, "PUT /profil kann die Einrichtung nicht abschliessen");
  r = await rufe("POST", "/lukas/einrichtung/abschliessen", { art: "selbststaendig", ort: "Köln" });
  assert.equal(r.status, 200);
  assert.equal(r.json.profil.eingerichtet, true);
  assert.equal(m.betreiberName(), "Anna", "Prompts sprechen den neuen Betreiber mit Vornamen an");
  r = await rufe("POST", "/lukas/einrichtung/erneut");
  assert.equal(r.json.profil.eingerichtet, false);
  assert.equal(r.json.profil.name, "Anna Beispiel", "erneut zeigen loescht nichts");
  await rufe("POST", "/lukas/einrichtung/abschliessen", {});

  // 3. Firmenwissen anlegen, aendern, loeschen, Fehler.
  r = await rufe("POST", "/lukas/firmenwissen", { titel: "Leistungen", inhalt: "Websites und Shops", bereich: "angebot" });
  assert.equal(r.status, 201);
  const wid = r.json.eintrag.id;
  assert.equal((await rufe("POST", "/lukas/firmenwissen", { titel: "", inhalt: "x" })).status, 400);
  assert.equal((await rufe("POST", "/lukas/firmenwissen", { titel: "Zu lang", inhalt: "x".repeat(40_001) })).status, 400);
  r = await rufe("PATCH", `/lukas/firmenwissen/${wid}`, { oeffentlich: false, bereich: "quatsch" });
  assert.equal(r.json.eintrag.oeffentlich, false);
  assert.equal(r.json.eintrag.bereich, "sonstiges", "unbekannter Bereich faellt auf sonstiges");
  assert.equal((await rufe("PATCH", "/lukas/firmenwissen/999999", { titel: "x" })).status, 404);
  assert.equal((await rufe("PATCH", "/lukas/firmenwissen/abc", { titel: "x" })).status, 400);
  const weg = (await rufe("POST", "/lukas/firmenwissen", { titel: "Weg", inhalt: "gleich weg" })).json.eintrag.id;
  assert.equal((await rufe("DELETE", `/lukas/firmenwissen/${weg}`)).status, 204);
  assert.equal((await rufe("DELETE", `/lukas/firmenwissen/${weg}`)).status, 404);
  assert.equal((await rufe("DELETE", "/lukas/firmenwissen/abc")).status, 400);

  // 4. Import-Vorschau: roh, Modell, Abschnitte, URL, Fehler.
  r = await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "datei", dateiname: "preise.md", text: "Paket S 990 €", gliedern: false });
  assert.equal(r.json.methode, "roh"); assert.equal(r.json.vorschlaege[0].titel, "preise");
  globalThis.__modell = () => 'Hier: {"eintraege":[{"titel":"Pakete","inhalt":"S 990 €","bereich":"angebot"},{"titel":"","inhalt":"leer"}]}';
  r = await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "Paket S 990 €" });
  assert.equal(r.json.methode, "modell"); assert.equal(r.json.vorschlaege.length, 1, "leere Titel fliegen raus");
  globalThis.__modell = () => "kein json";
  r = await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "# Firma\nWir sind klein.\n\n# Angebot\nWebsites." });
  assert.equal(r.json.methode, "abschnitte", "kaputte Modellantwort faellt auf Abschnitte zurueck");
  assert.ok(r.json.vorschlaege.length >= 1);
  globalThis.__modell = undefined;
  r = await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "url", url: "beispiel.de/leistungen" });
  assert.equal(r.status, 200); assert.equal(globalThis.__abgerufen, "https://beispiel.de/leistungen", "ohne Schema wird https ergaenzt");
  assert.equal((await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "url", url: "ftp://x" })).status, 400);
  assert.equal((await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "url" })).status, 400);
  assert.equal((await rufe("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "   " })).status, 400);
  r = await rufe("POST", "/lukas/firmenwissen/import", { eintraege: [{ titel: "Referenz", inhalt: "Shop für Bäckerei", bereich: "referenzen" }, { titel: "", inhalt: "kaputt" }], quelle: "datei", quelleDetail: "refs.md" });
  assert.equal(r.json.gespeichert, 1); assert.equal(r.json.fehler.length, 1);
  assert.equal((await rufe("POST", "/lukas/firmenwissen/import", { eintraege: [] })).status, 400);
  r = await rufe("GET", "/lukas/firmenwissen");
  assert.equal(r.json.eintraege.length, 2);

  // 5. Erinnerungen aus einer anderen KI.
  globalThis.__modell = () => '{"erinnerungen":[{"inhalt":"Mag kurze Antworten","kategorie":"vorlieben","wichtigkeit":7}]}';
  r = await rufe("POST", "/lukas/erinnerungen/vorschau", { text: "- Mag kurze Antworten\n- Wohnt in Köln", anbieter: "chatgpt" });
  assert.equal(r.status, 200); assert.equal(r.json.anbieter, "chatgpt");
  globalThis.__modell = undefined;
  r = await rufe("POST", "/lukas/erinnerungen/vorschau", { text: "- Mag kurze Antworten\n- Wohnt in Köln\n- x", anbieter: "unbekannt" });
  assert.equal(r.json.methode, "zeilen"); assert.equal(r.json.anbieter, "sonstige");
  assert.equal((await rufe("POST", "/lukas/erinnerungen/vorschau", { text: "" })).status, 400);
  r = await rufe("POST", "/lukas/erinnerungen/import", { anbieter: "claude", eintraege: r.json.vorschlaege });
  assert.ok(r.json.gespeichert >= 2);
  const erinnerungen = await anzahl("lukas_memories");

  // 6. Betriebsdaten, die das Zuruecksetzen ueberleben muessen, und Persoenliches.
  await db.query("INSERT INTO lukas_telefon_anfragen (session_id, zusammenfassung) VALUES ('s1','Kunde will Website')");
  await db.query("INSERT INTO lukas_mcp_servers (slug,name,url,tokens,code_verifier) VALUES ('x','X','https://mcp.example','{\"access_token\":\"GEHEIM-123\"}','GEHEIM-VERIFIER')");
  await db.query("INSERT INTO lukas_skills (name,beschreibung,anleitung,status) VALUES ('Angebot schreiben','','1. Bedarf 2. Preis','aktiv')");
  const ziel = (await db.query("INSERT INTO lukas_goals (title,description) VALUES ('Shop-Kampagne','drei Kunden') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO lukas_diary (content) VALUES ('Guter Tag')");

  // 7. Zielbilanz: Arbeitsgaenge zuordnen und Aufwand summieren.
  await m.mitVerbrauchsAuftrag("autonomie", undefined, async () => { await m.merkeZielArbeit(ziel); await m.merkeZielArbeit(ziel); });
  await m.merkeZielArbeit(ziel); // ohne Auftrag: nichts
  await m.merkeZielArbeit(-1);
  const roots = (await db.query("SELECT root_id FROM lukas_ziel_arbeit WHERE goal_id=$1", [ziel])).rows;
  assert.equal(roots.length, 1, "ein Arbeitsgang, doppelt gemeldet, zaehlt einmal");
  const root = roots[0].root_id;
  for (const [i, e] of [[1, 1000], [2, 3000]]) {
    await db.query(`INSERT INTO lukas_verbrauch_aufrufe (id,auftrag_id,root_id,model,provider,quelle,phase,status,eingabe,ausgabe,cache_lesen,kontext,dauer_ms)
      VALUES ($1,$2,$2,'m','p','autonomie','antwort','ok',$3,200,50000,'{"systemZeichen":0,"verlaufZeichen":0,"ergebnisZeichen":0,"schemaZeichen":0,"werkzeuge":0}',60000)`, [`a${i}`, root, e]);
  }
  await db.query("INSERT INTO lukas_verbrauch_abnahmen (id,root_id,ergebnis,beleg,pruefer) VALUES ('ab1',$1,'erfolgreich','Kunde unterschrieben','Anna')", [root]);
  const bilanz = await m.zielBilanz(ziel);
  assert.deepEqual(bilanz, { arbeitsgaenge: 1, aufrufe: 2, eingabe: 4000, cacheLesen: 100000, ausgabe: 400, modellSekunden: 120, abnahmenBestanden: 1, abnahmenAbgelehnt: 0 });
  assert.match(m.bilanzZeile(bilanz), /1 Arbeitsgang · 2 Modellaufrufe · 104 Tsd\. Tokens rein .* 2 min Modellzeit · Abnahmen: 1 bestanden/);
  assert.deepEqual(await m.zielBilanz(987654), { arbeitsgaenge: 0, aufrufe: 0, eingabe: 0, cacheLesen: 0, ausgabe: 0, modellSekunden: 0, abnahmenBestanden: 0, abnahmenAbgelehnt: 0 });
  const viele = await m.zielBilanzen([ziel, 987654]);
  assert.equal(viele.get(ziel).aufrufe, 2); assert.equal(viele.get(987654).arbeitsgaenge, 0);

  // 8. Export: vollstaendig, gueltiges JSON, ohne Geheimnisse.
  r = await rufe("GET", "/lukas/sicherung/export");
  assert.equal(r.status, 200);
  assert.match(r.kopf.get("content-disposition"), /attachment; filename="lukas-export-\d{4}-\d{2}-\d{2}\.json"/);
  const exp = r.json;
  assert.equal(exp.format, "lukas-export");
  assert.equal(exp.tabellen.lukas_memories.length, erinnerungen);
  assert.equal(exp.tabellen.lukas_ziel_arbeit.length, 1);
  assert.equal(exp.tabellen.lukas_profil[0].name, "Anna Beispiel");
  assert.doesNotMatch(JSON.stringify(exp), /GEHEIM-/, "MCP-Tokens und Verifier stehen nie im Export");
  assert.equal(exp.tabellen.lukas_mcp_servers[0].url, "https://mcp.example");

  // 9. Zuruecksetzen: nur mit Bestaetigungswort, nur Persoenliches.
  r = await rufe("GET", "/lukas/sicherung/uebersicht");
  assert.equal(r.json.persoenlich.lukas_goals, 1);
  assert.equal((await rufe("POST", "/lukas/sicherung/zuruecksetzen", { bestaetigung: "ja" })).status, 400);
  assert.equal(await anzahl("lukas_memories"), erinnerungen, "ohne Bestaetigungswort bleibt alles");
  r = await rufe("POST", "/lukas/sicherung/zuruecksetzen", { bestaetigung: "ZURUECKSETZEN" });
  assert.equal(r.status, 200);
  assert.equal(r.json.geloescht.lukas_memories, erinnerungen);
  for (const t of ["lukas_memories", "lukas_goals", "lukas_diary", "lukas_skills", "lukas_ziel_arbeit"]) assert.equal(await anzahl(t), 0, `${t} geleert`);
  assert.equal(await anzahl("lukas_telefon_anfragen"), 1, "Telefonanfragen bleiben");
  assert.equal(await anzahl("lukas_mcp_servers"), 1, "Zugaenge bleiben");
  assert.equal(await anzahl("lukas_firmenwissen"), 2, "Firmenwissen bleibt");
  assert.equal(await anzahl("lukas_verbrauch_aufrufe"), 2, "Verbrauchsbelege bleiben");
  r = await rufe("GET", "/lukas/einrichtung");
  assert.equal(r.json.eingerichtet, false, "nach dem Zuruecksetzen erscheint der Assistent wieder");
  assert.equal(r.json.profil.name, "Anna Beispiel", "der Name bleibt vorbelegt");

  // 10. Den Export wieder einlesen — nur, was ausgewaehlt ist.
  assert.equal((await rufe("POST", "/lukas/sicherung/import/vorschau", { daten: { format: "anders" } })).status, 400);
  assert.equal((await rufe("POST", "/lukas/sicherung/import/vorschau", { daten: { ...exp, version: 99 } })).status, 400);
  r = await rufe("POST", "/lukas/sicherung/import/vorschau", { daten: exp });
  assert.equal(r.json.uebersicht.lukas_memories, erinnerungen);
  assert.equal((await rufe("POST", "/lukas/sicherung/import", { daten: exp, auswahl: {} })).status, 400);
  r = await rufe("POST", "/lukas/sicherung/import", { daten: exp, auswahl: { erinnerungen: true, ziele: true, tagebuch: true, skills: true, profil: true, firmenwissen: "ja" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.eingelesen, { profil: 1, erinnerungen, ziele: 1, tagebuch: 1, skills: 1 });
  assert.equal(await anzahl("lukas_firmenwissen"), 2, "firmenwissen: \"ja\" ist keine Auswahl");
  assert.equal((await db.query("SELECT status FROM lukas_skills")).rows[0].status, "entwurf", "importierte Skills muessen neu freigegeben werden");
  r = await rufe("POST", "/lukas/sicherung/import", { daten: exp, auswahl: { firmenwissen: true } });
  assert.equal(r.json.eingelesen.firmenwissen, 2);
  assert.equal(await anzahl("lukas_firmenwissen"), 4);

  console.log("OK — Einrichtung, Firmenwissen, Erinnerungsimport, Zielbilanz, Export ohne Geheimnisse, Zuruecksetzen nur des Persoenlichen und Wiedereinlesen gegen echtes PostgreSQL.");
} finally {
  await db?.end().catch(() => {});
  if (server) await new Promise((ok) => server.close(ok));
  if (m?.pool) await m.pool.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => {});
  await admin.end();
  await rm(dir, { recursive: true, force: true });
}
