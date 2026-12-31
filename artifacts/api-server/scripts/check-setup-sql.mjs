// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Setting up, company knowledge, memory import, backup and targeting against a real PostgreSQL — via
 * the real HTTP routes. Therefore, it is not only checked that it is deleted, but above all what it
 * must NOT touch: telephone requests, profile name, company knowledge, consumption documents. And
 * that an export before that contains everything that can be read in again afterwards — without
 * secrets (MCP tokens).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";
import { pathToFileURL } from "node:url";
import pg from "pg";

let fixture;
const dir = await mkdtemp(join(process.cwd(), ".check-setup-sql-"));
let server, m, db;
try {
  fixture = await createTestDatabase();
  const url = new URL(fixture.url);
  process.env.DATABASE_URL = url.toString();
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  process.env.LUKAS_OWNER_NAME = "";
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TELNYX_API_KEY;

  // Model and web retrieval are dummies; controlled via globalThis.__modell.
  const out = join(dir, "e.mjs");
  await build({
    stdin: {
      contents: [
        "export { default as router } from './artifacts/api-server/src/routes/setup-wizard';",
        "export * from './artifacts/api-server/src/lib/goal-summary';",
        "export { mitVerbrauchsAuftrag } from './artifacts/api-server/src/lib/usage-job';",
        "export { profilJetzt, betreiberName } from './artifacts/api-server/src/lib/operator';",
        "export { pool } from '@workspace/db';",
        "export { default as express } from 'express';",
      ].join("\n"),
      resolveDir: process.cwd(),
    },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "attrappen", setup(x) {
      x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      x.onResolve({ filter: /\/ai\/model-client$|\/web-reader$|\/logger$/ }, (a) => ({ path: a.path, namespace: "attrappe" }));
      x.onLoad({ filter: /model-client$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "export async function callLukasModel(){ const f=globalThis.__modell; if(!f) throw new Error('kein Modell'); return { content: f() }; }" }));
      x.onLoad({ filter: /web-reader$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "export async function fetchUrl(u){ globalThis.__abgerufen=u; return 'Wir bauen Websites.\\n\\nPakete ab 990 Euro.'; } export async function browsePage(){ return ''; }" }));
      x.onLoad({ filter: /logger$/, namespace: "attrappe" }, () => ({ loader: "js", contents:
        "const n=()=>{}; export const logger={info:n,warn:n,error:n,debug:n,child(){return logger}};" }));
    } }],
  });
  m = await import(pathToFileURL(out).href);
  // As with the depart.ts in the real server: an error on a dormant connection (here: DROP DATABASE
  // ... WITH (FORCE) when cleaning up) must not end the process.
  m.pool.on("error", () => {});
  const app = m.express();
  // As in app.ts: the large uploads are read by the setup router itself.
  const small = m.express.json();
  app.use((req, res, next) => (/^(?:\/api)?\/lukas\/(?:sicherung\/import|erinnerungen\/|firmenwissen\/import)/.test(req.path) ? next() : small(req, res, next)));
  app.use("/api", m.router);
  server = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const basis = `http://127.0.0.1:${server.address().port}/api`;
  const calls = async (methodValue, pathValue, body) => {
    const r = await fetch(basis + pathValue, { method: methodValue, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: r.status, json, kopf: r.headers };
  };
  db = new pg.Client({ connectionString: process.env.DATABASE_URL }); db.on("error", () => {}); await db.connect();
  const count = async (t) => (await db.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;

  // Fresh installation: not set up, author fixed, no telephone.
  let r = await calls("GET", "/lukas/einrichtung");
  assert.equal(r.status, 200);
  assert.equal(r.json.eingerichtet, false);
  assert.equal(r.json.urheber.name, "Issa Hareb");
  assert.equal(r.json.telefon.eingerichtet, false, "without own access data no telephone");
  assert.equal(r.kopf.get("cache-control"), "no-store");

  // Completion needs a name; set up does not come via PUT.
  assert.equal((await calls("POST", "/lukas/einrichtung/abschliessen", {})).status, 400);
  r = await calls("PUT", "/lukas/profil", { name: "  Anna\u0007 Beispiel ", art: "hacker", eingerichtet: true, firma: "Beispiel Studio" });
  assert.equal(r.status, 200);
  assert.equal(r.json.profil.name, "Anna Beispiel", "Control signs and rowers removed");
  assert.equal(r.json.profil.art, null, "Unknown species is rejected");
  assert.equal(r.json.profil.eingerichtet, false, "PUT /profile cannot complete the device");
  r = await calls("POST", "/lukas/einrichtung/abschliessen", { art: "selbststaendig", ort: "Köln" });
  assert.equal(r.status, 200);
  assert.equal(r.json.profil.eingerichtet, true);
  assert.equal(m.betreiberName(), "Anna", "Prompts address the new operator with first name");
  r = await calls("POST", "/lukas/einrichtung/erneut");
  assert.equal(r.json.profil.eingerichtet, false);
  assert.equal(r.json.profil.name, "Anna Beispiel", "erneut zeigen loescht nichts");
  await calls("POST", "/lukas/einrichtung/abschliessen", {});

  // Create company knowledge, change, delete, mistake.
  r = await calls("POST", "/lukas/firmenwissen", { titel: "Leistungen", inhalt: "Websites und Shops", bereich: "angebot" });
  assert.equal(r.status, 201);
  const wid = r.json.eintrag.id;
  assert.equal((await calls("POST", "/lukas/firmenwissen", { titel: "", inhalt: "x" })).status, 400);
  assert.equal((await calls("POST", "/lukas/firmenwissen", { titel: "Zu lang", inhalt: "x".repeat(40_001) })).status, 400);
  r = await calls("PATCH", `/lukas/firmenwissen/${wid}`, { oeffentlich: false, bereich: "quatsch" });
  assert.equal(r.json.eintrag.oeffentlich, false);
  assert.equal(r.json.eintrag.bereich, "sonstiges", "unknown area is located on other");
  assert.equal((await calls("PATCH", "/lukas/firmenwissen/999999", { titel: "x" })).status, 404);
  assert.equal((await calls("PATCH", "/lukas/firmenwissen/abc", { titel: "x" })).status, 400);
  const away = (await calls("POST", "/lukas/firmenwissen", { titel: "Weg", inhalt: "gleich weg" })).json.eintrag.id;
  assert.equal((await calls("DELETE", `/lukas/firmenwissen/${away}`)).status, 204);
  assert.equal((await calls("DELETE", `/lukas/firmenwissen/${away}`)).status, 404);
  assert.equal((await calls("DELETE", "/lukas/firmenwissen/abc")).status, 400);

  // Import preview: raw, model, sections, URL, error.
  r = await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "datei", dateiname: "preise.md", text: "Paket S 990 €", gliedern: false });
  assert.equal(r.json.methode, "roh"); assert.equal(r.json.vorschlaege[0].titel, "preise");
  globalThis.__modell = () => 'Hier: {"eintraege":[{"titel":"Pakete","inhalt":"S 990 €","bereich":"angebot"},{"titel":"","inhalt":"leer"}]}';
  r = await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "Paket S 990 €" });
  assert.equal(r.json.methode, "modell"); assert.equal(r.json.vorschlaege.length, 1, "leere Titel fliegen raus");
  globalThis.__modell = () => "kein json";
  r = await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "# Firma\nWir sind klein.\n\n# Angebot\nWebsites." });
  assert.equal(r.json.methode, "abschnitte", "broken model response returns to sections");
  assert.ok(r.json.vorschlaege.length >= 1);
  globalThis.__modell = undefined;
  r = await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "url", url: "beispiel.de/leistungen" });
  assert.equal(r.status, 200); assert.equal(globalThis.__abgerufen, "https://beispiel.de/leistungen", "https is obtained without a schema");
  assert.equal((await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "url", url: "ftp://x" })).status, 400);
  assert.equal((await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "url" })).status, 400);
  assert.equal((await calls("POST", "/lukas/firmenwissen/import/vorschau", { art: "text", text: "   " })).status, 400);
  r = await calls("POST", "/lukas/firmenwissen/import", { eintraege: [{ titel: "Referenz", inhalt: "Shop für Bäckerei", bereich: "referenzen", oeffentlich:true }, { titel: "", inhalt: "kaputt" }], quelle: "datei", quelleDetail: "refs.md" });
  assert.equal(r.json.gespeichert, 1); assert.equal(r.json.fehler.length, 1);
  assert.equal((await calls("POST", "/lukas/firmenwissen/import", { eintraege: [] })).status, 400);
  r = await calls("GET", "/lukas/firmenwissen");
  assert.equal(r.json.eintraege.length, 2);
  assert.equal(r.json.eintraege.find(e=>e.titel==="Referenz").oeffentlich,false,"A model proposal cannot confer public visibility");

  // 5 Memories from another AI.
  globalThis.__modell = () => '{"erinnerungen":[{"inhalt":"Mag kurze Antworten","kategorie":"vorlieben","wichtigkeit":7}]}';
  r = await calls("POST", "/lukas/erinnerungen/vorschau", { text: "- Mag kurze Antworten\n- Wohnt in Köln", anbieter: "chatgpt" });
  assert.equal(r.status, 200); assert.equal(r.json.anbieter, "chatgpt");
  globalThis.__modell = undefined;
  r = await calls("POST", "/lukas/erinnerungen/vorschau", { text: "- Mag kurze Antworten\n- Wohnt in Köln\n- x", anbieter: "unbekannt" });
  assert.equal(r.json.methode, "zeilen"); assert.equal(r.json.anbieter, "sonstige");
  assert.equal((await calls("POST", "/lukas/erinnerungen/vorschau", { text: "" })).status, 400);
  r = await calls("POST", "/lukas/erinnerungen/import", { anbieter: "claude", eintraege: r.json.vorschlaege });
  assert.ok(r.json.gespeichert >= 2);
  // A long list comes in parts, and a part that is sent again adds nothing.
  const plenty = Array.from({ length: 450 }, (_, i) => ({ inhalt: `Projekt ${i} läuft noch` }));
  assert.equal((await calls("POST", "/lukas/erinnerungen/import", { anbieter: "claude", eintraege: plenty })).json.gespeichert, 450);
  assert.equal((await calls("POST", "/lukas/erinnerungen/import", { anbieter: "claude", eintraege: [...plenty, { inhalt: "PROJEKT 1 läuft noch" }, { inhalt: "Projekt neu" }] })).json.gespeichert, 1);
  const memories = await count("lukas_memories");

  // Operational data that must survive the resetting, and personal data.
  await db.query("INSERT INTO lukas_telefon_anfragen (session_id, zusammenfassung) VALUES ('s1','Kunde will Website')");
  await db.query("INSERT INTO lukas_mcp_servers (slug,name,url,tokens,code_verifier) VALUES ('x','X','https://mcp.example','{\"access_token\":\"GEHEIM-123\"}','GEHEIM-VERIFIER')");
  await db.query("INSERT INTO lukas_skills (name,beschreibung,anleitung,status) VALUES ('Angebot schreiben','','1. Bedarf 2. Preis','aktiv')");
  const goal = (await db.query("INSERT INTO lukas_goals (title,description) VALUES ('Shop-Kampagne','drei Kunden') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO lukas_diary (content) VALUES ('Guter Tag')");

  // Target balance: assigning work time and summing effort.
  await m.mitVerbrauchsAuftrag("autonomie", undefined, async () => { await m.merkeZielArbeit(goal); await m.merkeZielArbeit(goal); });
  await m.merkeZielArbeit(goal); // Without a mandate: nothing
  await m.merkeZielArbeit(-1);
  const roots = (await db.query("SELECT root_id FROM lukas_ziel_arbeit WHERE goal_id=$1", [goal])).rows;
  assert.equal(roots.length, 1, "one operation, reported twice, counts once");
  const root = roots[0].root_id;
  for (const [i, e] of [[1, 1000], [2, 3000]]) {
    await db.query(`INSERT INTO lukas_verbrauch_aufrufe (id,auftrag_id,root_id,model,provider,quelle,phase,status,eingabe,ausgabe,cache_lesen,kontext,dauer_ms)
      VALUES ($1,$2,$2,'m','p','autonomie','antwort','ok',$3,200,50000,'{"systemZeichen":0,"verlaufZeichen":0,"ergebnisZeichen":0,"schemaZeichen":0,"werkzeuge":0}',60000)`, [`a${i}`, root, e]);
  }
  await db.query("INSERT INTO lukas_verbrauch_abnahmen (id,root_id,ergebnis,beleg,pruefer) VALUES ('ab1',$1,'erfolgreich','Kunde unterschrieben','Anna')", [root]);
  const summary = await m.zielBilanz(goal);
  assert.deepEqual(summary, { arbeitsgaenge: 1, aufrufe: 2, eingabe: 4000, cacheLesen: 100000, ausgabe: 400, modellSekunden: 120, abnahmenBestanden: 1, abnahmenAbgelehnt: 0 });
  assert.match(m.bilanzZeile(summary), /1 Arbeitsgang · 2 Modellaufrufe · 104 Tsd\. Tokens rein .* 2 min Modellzeit · Abnahmen: 1 bestanden/);
  assert.deepEqual(await m.zielBilanz(987654), { arbeitsgaenge: 0, aufrufe: 0, eingabe: 0, cacheLesen: 0, ausgabe: 0, modellSekunden: 0, abnahmenBestanden: 0, abnahmenAbgelehnt: 0 });
  const many = await m.zielBilanzen([goal, 987654]);
  assert.equal(many.get(goal).aufrufe, 2); assert.equal(many.get(987654).arbeitsgaenge, 0);

  // Export: Complete, guile JSON, without secrets.
  r = await calls("GET", "/lukas/sicherung/export");
  assert.equal(r.status, 200);
  assert.match(r.kopf.get("content-disposition"), /attachment; filename="lukas-export-\d{4}-\d{2}-\d{2}\.json"/);
  const exp = r.json;
  assert.equal(exp.format, "lukas-export");
  assert.equal(exp.tabellen.lukas_memories.length, memories);
  assert.equal(exp.tabellen.lukas_ziel_arbeit.length, 1);
  assert.equal(exp.tabellen.lukas_profil[0].name, "Anna Beispiel");
  assert.doesNotMatch(JSON.stringify(exp), /GEHEIM-/, "MCP Tokens and Verifiers Never Exported");
  assert.equal(exp.tabellen.lukas_mcp_servers[0].url, "https://mcp.example");

  // 9: only with affirmation word, only personal.
  r = await calls("GET", "/lukas/sicherung/uebersicht");
  assert.equal(r.json.persoenlich.lukas_goals, 1);
  assert.equal((await calls("POST", "/lukas/sicherung/zuruecksetzen", { bestaetigung: "ja" })).status, 400);
  assert.equal(await count("lukas_memories"), memories, "Without a word of assent, everything remains");
  r = await calls("POST", "/lukas/sicherung/zuruecksetzen", { bestaetigung: "ZURUECKSETZEN" });
  assert.equal(r.status, 200);
  assert.equal(r.json.geloescht.lukas_memories, memories);
  for (const t of ["lukas_memories", "lukas_goals", "lukas_diary", "lukas_skills", "lukas_ziel_arbeit"]) assert.equal(await count(t), 0, `${t} geleert`);
  assert.equal(await count("lukas_telefon_anfragen"), 1, "Telephone requests remain");
  assert.equal(await count("lukas_mcp_servers"), 1, "Remaining turns");
  assert.equal(await count("lukas_firmenwissen"), 2, "Company knowledge remains");
  assert.equal(await count("lukas_verbrauch_aufrufe"), 2, "Remaining consumption records");
  r = await calls("GET", "/lukas/einrichtung");
  assert.equal(r.json.eingerichtet, false, "After the resetting, the assistant appears again");
  assert.equal(r.json.profil.name, "Anna Beispiel", "The name remains pre-determined");

  // Read the export again – only what is selected.
  assert.equal((await calls("POST", "/lukas/sicherung/import/vorschau", { daten: { format: "anders" } })).status, 400);
  assert.equal((await calls("POST", "/lukas/sicherung/import/vorschau", { daten: { ...exp, version: 99 } })).status, 400);
  r = await calls("POST", "/lukas/sicherung/import/vorschau", { daten: exp });
  assert.equal(r.json.uebersicht.lukas_memories, memories);
  assert.equal((await calls("POST", "/lukas/sicherung/import", { daten: exp, auswahl: {} })).status, 400);
  r = await calls("POST", "/lukas/sicherung/import", { daten: exp, auswahl: { erinnerungen: true, ziele: true, tagebuch: true, skills: true, profil: true, firmenwissen: "ja" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.eingelesen, { profil: 1, erinnerungen: memories, ziele: 1, tagebuch: 1, skills: 1 });
  assert.equal(await count("lukas_firmenwissen"), 2, "Company knowledge: \"Yes\" is not a choice");
  assert.equal((await db.query("SELECT status FROM lukas_skills")).rows[0].status, "entwurf", "Imported skills must be released");
  r = await calls("POST", "/lukas/sicherung/import", { daten: exp, auswahl: { firmenwissen: true } });
  assert.equal(r.json.eingelesen.firmenwissen, 2);
  assert.equal(await count("lukas_firmenwissen"), 4);

  console.log("OK — setup, company knowledge, memory import, target balance, export without secrets, resetting only the personal and re-reading against real PostgreSQL.");
} finally {
  await db?.end().catch(() => {});
  if (server) await new Promise((ok) => server.close(ok));
  if (m?.pool) await m.pool.end().catch(() => {});
  try { await fixture?.close(); } finally { await rm(dir, { recursive: true, force: true }); }
}
