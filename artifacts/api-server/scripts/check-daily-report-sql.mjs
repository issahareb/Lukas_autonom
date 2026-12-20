// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Daily report against a real PostgreSQL (migrations as in the deploy): - counts only lines of the
 * German calendar day (border at midnight Berlin) - shows actions, unclear exits, approvals,
 * customer channels, finds of fact checking and model calls - nothing before the reporting hour;
 * afterwards exactly one report per day, even if two instances check simultaneously; as a report and
 * optionally Mail counters and finds from the chat end up in your own tables Needs
 * ADMIN_DATABASE_URL (is provided in CI by a Postgres service).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import pg from "pg";
import express from "express";

const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error("ADMIN_DATABASE_URL for disposable PostgreSQL required");
const name = "tagesbericht_" + process.pid;
const admin = new pg.Client({ connectionString: adminUrl });
admin.on("error", () => {});
await admin.connect();
const dir = await mkdtemp(join(process.cwd(), ".tagesbericht-sql-"));
let client, m, server;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl); url.pathname = "/" + name; process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  client = new pg.Client({ connectionString: url.toString() });
  client.on("error", () => {});
  await client.connect();

  const out = join(dir, "t.mjs");
  await build({
    stdin: { contents: "export * from './artifacts/api-server/src/lib/daily-report';export {pool} from '@workspace/db';export {default as router} from './artifacts/api-server/src/routes/phone-enquiries';export {leseAnfragen} from './artifacts/api-server/src/lib/read-enquiries';export {preparePhoneEnquiry} from './artifacts/api-server/src/lib/phone-enquiries';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(b) {
      b.onResolve({ filter: /^\.\/(ai\/model-client|ai\/model-router|email|operator|sales)$/ }, args => ({path:args.path,namespace:"offline"}));
      b.onLoad({filter:/.*/,namespace:"offline"}, () => ({contents:`const fail=()=>{throw Error("External services disabled")}; export {fail as sendEmail,fail as callLukasModel,fail as directRoute,fail as profilJetzt,fail as auftraggeberName}`}));
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
    } }],
  });
  m = await import(out);
  m.pool.on("error", () => {});

  // 16.12.2026 in German time: 15.12.23:00 UTC to 16.12.2300 UTC.
  const TAG = "2026-12-16";
  const drin = "2026-12-16 12:00:00+00", before = "2026-12-15 22:30:00+00", afterwards = "2026-12-16 23:30:00+00";
  // lukas_aktion.created_at is without a time zone and is in UTC.
  await client.query(`INSERT INTO lukas_aktionen (werkzeug, fingerabdruck, status, ergebnis, created_at) VALUES
    ('email_send','a','erfolgreich','Mail an kunde@example.com gesendet','2026-12-16 08:00:00'),
    ('send_sms','b','unklar','Zeitüberschreitung nach dem Senden','2026-12-16 20:00:00'),
    ('email_send','c','erfolgreich','gehört zum Vortag','2026-12-15 22:30:00')`);
  await client.query(`INSERT INTO lukas_approvals (tool, risk_tier, arguments_hash, arguments_preview, status, created_at, expires_at) VALUES
    ('email_send','R2','h1','An: kunde@example.com Betreff: Angebot','used',$1, now() + interval '1 day'),
    ('send_sms','R2','h2','An: +49 170 Text: Termin morgen','denied',$1, now() + interval '1 day'),
    ('email_send','R2','h3','offen und noch gültig','pending',$2, now() + interval '1 day')`, [drin, before]);
  await client.query(`INSERT INTO lukas_telefon_anrufe (richtung, nummer, ergebnis, created_at) VALUES
    ('eingehend','491','ok',$1),('eingehend','492','ok',$1),('ausgehend','493','ok',$1),('eingehend','494','ok',$2)`, [drin, afterwards]);
  await client.query(`INSERT INTO lukas_telefon_anfragen (session_id, created_at) VALUES ('s1',$1)`, [drin]);
  await client.query(`INSERT INTO lukas_kanal_antworten (tag, kanal, antworten) VALUES ($1,'web',12),('2026-12-15','web',99)`, [TAG]);
  await client.query(`INSERT INTO lukas_faktenpruefung (kanal, satz, fehlend, ersetzt, created_at) VALUES
    ('web','Heute 15 % Rabatt für dich.','15',true,$1),
    ('telefon','Das kostet 800 Euro.','800',false,$1),
    ('telefon','gehört zum Folgetag 999 €','999',false,$2)`, [drin, afterwards]);
  await client.query(`INSERT INTO lukas_verbrauch_aufrufe (id, auftrag_id, root_id, model, provider, quelle, phase, status, eingabe, ausgabe, kontext, dauer_ms, gestartet_at) VALUES
    ('v1','a','a','m','p','chat','x','ok',1000,200,'{}',5,$1),('v2','a','a','m','p','chat','x','ok',500,100,'{}',5,$1),('v3','a','a','m','p','chat','x','ok',7,7,'{}',5,$2)`, [drin, before]);

  const text = await m.erstelleTagesbericht(TAG);
  assert.match(text, /^Tagesbericht für 16\.12\.2026/);
  assert.match(text, /AKTIONEN MIT WIRKUNG NACH AUSSEN: 2 \(1 erfolgreich, 1 unklar\)/);
  assert.match(text, /email_send: erfolgreich — Mail an kunde@example.com gesendet/);
  assert.match(text, /1 mit unklarem Ausgang/);
  assert.doesNotMatch(text, /gehört zum Vortag|gehört zum Folgetag/);
  assert.match(text, /FREIGABEN: 1 used, 1 denied; jetzt offen: 1/);
  assert.match(text, /12 Antworten im Website-Chat, 2 eingehende und 1 ausgehende Anrufe, 1 aufgenommene Telefonanfragen/);
  assert.match(text, /1 Sätze im Chat abgefangen, 1 am Telefon gesagt/);
  assert.match(text, /Telefon, bitte nachprüfen: „Das kostet 800 Euro\.“ \(ohne Quelle: 800\)/);
  assert.match(text, /MODELLAUFRUFE: 2 \(1\.500 Token rein, 300 raus\)/);

  // Delivery: nothing before 7 o'clock, then exactly once, even at two instances.
  const early = new Date("2026-12-17T05:30:00Z"); // 06:30 in Berlin
  const late = new Date("2026-12-17T07:10:00Z"); // 08:10 in Berlin
  const mails = [];
  const mail = async (...a) => { mails.push(a); };
  process.env.LUKAS_TAGESBERICHT_EMAIL = "betreiber@example.com";
  assert.equal(await m.tagesberichtFaellig(early, m.pool, mail), null);
  const two = await Promise.all([m.tagesberichtFaellig(late, m.pool, mail), m.tagesberichtFaellig(late, m.pool, mail)]);
  assert.equal(two.filter(Boolean).length, 1, "genau eine Instanz erstellt den Bericht");
  assert.equal(await m.tagesberichtFaellig(late, m.pool, mail), null, "zweiter Lauf am selben Tag");
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].slice(0, 2), ["betreiber@example.com", "Lukas: Tagesbericht 16.12.2026"]);
  const meld = (await client.query("SELECT betreff, dringend FROM lukas_meldungen")).rows;
  assert.deepEqual(meld, [{ betreff: "Tagesbericht 16.12.2026", dringend: false }]);
  assert.equal((await client.query("SELECT count(*)::int n FROM lukas_tagesberichte")).rows[0].n, 1);

  const reportId = (await client.query("SELECT id FROM lukas_meldungen")).rows[0].id;
  assert.equal(await m.markReportRead(reportId),true);
  assert.equal(await m.markReportRead(reportId),false);
  assert.deepEqual((await client.query("SELECT status,gelesen,antwort FROM lukas_meldungen")).rows[0],
    {status:"erledigt",gelesen:true,antwort:null});
  const other = await client.query("INSERT INTO lukas_meldungen(betreff,text) VALUES ('Tagesbericht 16.12.2026','other') RETURNING id");
  assert.equal(await m.markReportRead(other.rows[0].id),false);

  // Local router and migrated database. Auth is covered separately by check-phone-enquiry-routes.
  const app = express(); app.use(express.json(),m.router);
  server = app.listen(0,"127.0.0.1");
  await new Promise((resolve,reject)=>server.once("listening",resolve).once("error",reject));
  const request = async (path, method="GET", body, expected=200) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/telefon/anfragen${path}`,{
      method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
    });
    assert.equal(res.status,expected,path);
    if(path==="/personal-number") assert.equal(res.headers.get("cache-control"),"no-store");
    return res.json();
  };
  const existing = (await client.query(`INSERT INTO lukas_telefon_anfragen(session_id,nummer,auswertung,zusammenfassung,notiz)
    VALUES ('old','4915100000001','fertig','private test','note'),('business','4915100000002','fertig','work','note'),
      ('withheld','','fertig','anonymous','note') RETURNING id`)).rows.map(x=>x.id);
  const [personal,work,unknown] = existing;
  assert.equal((await request("/personal-number")).number,null);
  await request("/personal-number","PUT",{number:"0151 00000001"});
  assert.equal((await request("/personal-number")).number,"+4915100000001");
  assert.equal(await m.preparePhoneEnquiry("private-new","004915100000001",undefined,()=>{}),undefined);
  assert.ok(await m.preparePhoneEnquiry("business-new","+4915100000002",undefined,()=>{}));
  assert.equal((await client.query("SELECT id FROM lukas_telefon_anfragen WHERE session_id='private-new'")).rowCount,0);
  assert.equal((await request("?q=private")).total,0);
  assert.ok(!(await m.leseAnfragen()).includes("private test"));
  await request("/"+personal,"PATCH",{status:"erledigt"},404);
  await request("/batch","POST",{ids:[personal,work],action:"delete"},409);
  await request("/batch","POST",{ids:[work,2147483647],action:"complete"},409);
  assert.equal((await request("?q=work")).rows[0].status,"neu");
  assert.equal((await request("/batch","POST",{ids:[work,unknown],action:"complete"})).changed,2);
  assert.equal((await request("?status=erledigt")).total,2);
  assert.equal((await request("?q=work")).rows[0].notiz,"note");
  assert.equal((await request("/batch","POST",{ids:[work,unknown],action:"delete"})).changed,2);
  await request("/personal-number","PUT",{number:null});
  assert.equal((await request("?q=private")).total,1);
  assert.equal((await client.query("SELECT count(*)::int n FROM lukas_telefon_anrufe")).rows[0].n,4);
  console.log("PASS Phone inbox: exclusion, normalization, history, atomic completion and deletion, report acknowledgement.");

  // Recording from ongoing operations.
  m.zaehleAntwort("web"); m.zaehleAntwort("web");
  m.merkeFund("web", { satz: "Nur heute 20 % günstiger.", fehlend: ["20"] }, true);
  await new Promise((r) => setTimeout(r, 300));
  const today = (await client.query("SELECT antworten FROM lukas_kanal_antworten WHERE tag=(now() AT TIME ZONE 'Europe/Berlin')::date AND kanal='web'")).rows[0];
  assert.equal(today.antworten, 2);
  assert.equal((await client.query("SELECT count(*)::int n FROM lukas_faktenpruefung WHERE satz LIKE 'Nur heute%' AND ersetzt")).rows[0].n, 1);

  console.log("PASS Daily Report (PostgreSQL): Daily Border Berlin, Actions/Approvals/Canals/Funds/Consumption, Hour, exactly one report at two instances, Message and Mail, Capture");
} catch (e) {
  console.error("TESTFEHLER:", e?.message); console.error(String(e?.stack).split("\n").filter((l) => l.includes(" at ")).slice(0, 3).join("\n")); process.exitCode = 1;
} finally {
  server?.close();
  if (m) await m.pool.end().catch(() => {});
  if (client) await client.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); await rm(dir, { recursive: true, force: true });
}
