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
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";
import { pathToFileURL } from "node:url";
import pg from "pg";
import express from "express";

let fixture;
const dir = await mkdtemp(join(process.cwd(), ".check-daily-report-sql-"));
let client, m, server;
try {
  process.env.LUKAS_WALLET_TENANT = "personal";
  delete process.env.LUKAS_DAILY_REPORT_LANGUAGE;
  delete process.env.LUKAS_TAGESBERICHT_STUNDE;
  delete process.env.LUKAS_TAGESBERICHT;
  delete process.env.LUKAS_TAGESBERICHT_EMAIL;
  fixture = await createTestDatabase();
  const url = new URL(fixture.url);
  process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = "production";
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  client = new pg.Client({ connectionString: url.toString() });
  client.on("error", () => {});
  await client.connect();

  const out = join(dir, "t.mjs");
  await build({
    stdin: { contents: "export * from './artifacts/api-server/src/lib/daily-report';export {reportFacts,isQuietReport} from './artifacts/api-server/src/lib/report-facts';export {pool} from '@workspace/db';export {default as router} from './artifacts/api-server/src/routes/phone-enquiries';export {readEnquiries} from './artifacts/api-server/src/lib/read-enquiries';export {preparePhoneEnquiry} from './artifacts/api-server/src/lib/phone-enquiries';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "workspace", setup(b) {
      b.onResolve({ filter: /^\.\/(ai\/model-client|ai\/model-router|email|operator|sales)$/ }, args => ({path:args.path,namespace:"offline"}));
      b.onLoad({filter:/.*/,namespace:"offline"}, () => ({contents:`const fail=()=>{throw Error("External services disabled")}; export {fail as sendEmail,fail as callLukasModel,fail as directRoute,fail as profileNow,fail as requesterName}`}));
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
    } }],
  });
  m = await import(pathToFileURL(out).href);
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

  await client.query(`INSERT INTO lukas_approvals (tenant_id, tool, risk_tier, arguments_hash, arguments_preview, status, created_at, expires_at) VALUES
    ('second-organization','browser_do','R3','h4','other-wallet-fixture','used',$1, now() + interval '1 day'),
    ('second-organization','wallet','R3','h5','other-wallet-fixture','pending',$1, now() + interval '1 day')`, [drin]);
  const text = await m.erstelleTagesbericht(TAG);
  assert.doesNotMatch(text, /other-wallet-fixture/);
  assert.match(text, /^Tagesbericht für 16\.12\.2026/);
  assert.match(text, /AKTIONEN MIT WIRKUNG NACH AUSSEN: 2 \(1 erfolgreich, 1 unklar\)/);
  assert.match(text, /email_send · erfolgreich — Mail an kunde@example.com gesendet/);
  assert.match(text, /1 mit unklarem Ausgang/);
  assert.doesNotMatch(text, /gehört zum Vortag|gehört zum Folgetag/);
  assert.match(text, /FREIGABEN: 1 genutzt, 1 abgelehnt · jetzt offen 1/);
  assert.match(text, /Antworten im Website-Chat 12 · Anrufe eingehend 2 · ausgehend 1 · Telefonanfragen 1/);
  assert.match(text, /Im Chat zurückgehalten 1 · nach dem Telefonat zu prüfen 1/);
  assert.match(text, /Am Telefon gesagt „Das kostet 800 Euro\.“ \(nicht belegt · 800\)/);
  assert.match(text, /MODELLAUFRUFE: 2 \(1\.500 Token rein, 300 raus\)/);

  // The inbox shows the same report as one line and a few numbers.
  const facts = m.reportFacts({ betreff: "Tagesbericht 16.12.2026", text });
  assert.deepEqual({ ...facts, notes: facts.notes.length }, { day: TAG, toCheck: 2, toSettle: 1, notes: 2, actions: 2, approvals: 2, chats: 12, callsIn: 2, callsOut: 1, requests: 1, modelCalls: 2 });
  assert.match(facts.notes[1], /^Am Telefon gesagt „Das kostet 800 Euro/);
  assert.equal(m.isQuietReport({ betreff: "Tagesbericht 16.12.2026", text }), false);
  const calm = await m.erstelleTagesbericht("2026-11-03");
  assert.deepEqual(m.reportFacts({ betreff: "Tagesbericht 03.11.2026", text: calm }),
    { day: "2026-11-03", toCheck: 0, toSettle: 0, notes: [], actions: 0, approvals: 0, chats: 0, callsIn: 0, callsOut: 0, requests: 0, modelCalls: 0 });
  assert.equal(m.isQuietReport({ betreff: "Tagesbericht 03.11.2026", text: calm }), true);
  assert.equal(m.isQuietReport({ betreff: "Tagesbericht 16.12.2026", text: text.split("\n").filter(line => !line.includes("mit unklarem")).join("\n") }), true, "a sentence to read again waits for nobody");
  // The wording before December 30th, several uncertain results in one line, and what is no report.
  const older = calm.replace("Antworten im Website-Chat 0", "Website-Antworten 6");
  assert.equal(m.reportFacts({ betreff: "Tagesbericht 03.11.2026", text: older }).chats, 6);
  assert.equal(m.reportFacts({ betreff: "Tagesbericht 16.12.2026", text: text.replace("! 1 mit unklarem", "! 3 mit unklarem") }).toCheck, 4);
  for (const [betreff, other] of [["Tagesbericht 04.11.2026", calm], ["Frage", calm], ["Tagesbericht 03.11.2026", calm + "\nx"], ["Tagesbericht 03.11.2026", calm.replace("MODELLAUFRUFE", "AUFRUFE")],
    ["Tagesbericht 03.11.2026", calm.replace("FREIGABEN", "X")], ["Tagesbericht 03.11.2026", calm.replace("AKTIONEN", "X")], ["Tagesbericht 03.11.2026", calm.replace("KUNDENKONTAKT", "X")]])
    assert.equal(m.reportFacts({ betreff, text: other }), null, betreff);

  // Delivery: nothing before 7 o'clock, then exactly once, even at two instances.
  const early = new Date("2026-12-17T05:30:00Z"); // 06:30 in Berlin
  const late = new Date("2026-12-17T07:10:00Z"); // 08:10 in Berlin
  const mails = [];
  const mail = async (...a) => { mails.push(a); };
  process.env.LUKAS_TAGESBERICHT_EMAIL = "betreiber@example.com";
  assert.equal(await m.tagesberichtFaellig(early, m.pool, mail), null);
  const two = await Promise.all([m.tagesberichtFaellig(late, m.pool, mail), m.tagesberichtFaellig(late, m.pool, mail)]);
  assert.equal(two.filter(Boolean).length, 1, "One instance creates the report");
  assert.equal(await m.tagesberichtFaellig(late, m.pool, mail), null, "same day remains closed");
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

  // A local calendar day may have 23 or 25 hours. The decision belongs
  // to the Berlin date even when the process clock is elsewhere.
  const defects = [];
  for (const [instant, delta, expected] of [
    ["2026-03-29T22:15:00Z", -1, "2026-03-29"],
    ["2026-10-25T22:30:00Z", -1, "2026-10-24"],
    ["2026-03-28T22:30:00Z", 1, "2026-03-29"],
    ["2026-10-24T22:30:00Z", 1, "2026-10-26"],
    ["2026-10-25T00:15:00Z", -1, "2026-10-24"],
    ["2026-10-25T01:15:00Z", -1, "2026-10-24"],
    ["2028-02-29T23:15:00Z", -1, "2028-02-29"],
    ["2026-12-31T23:00:00Z", -1, "2026-12-31"],
  ]) {
    const actual = m.tagInDeutschland(new Date(instant), delta);
    if (actual !== expected) defects.push({ instant, delta, expected, actual });
  }
  const rejected = new Date("2026-12-18T07:15:00Z");
  await client.query(`CREATE FUNCTION reject_notice() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'fixture refused notice'; END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER reject_notice BEFORE INSERT ON lukas_meldungen FOR EACH ROW EXECUTE FUNCTION reject_notice()`);
  await assert.rejects(m.tagesberichtFaellig(rejected, m.pool, mail), /fixture refused notice/);
  const countDay = async (day) => (await client.query(
    "SELECT count(*)::int AS n FROM lukas_tagesberichte WHERE tag = $1::date", [day])).rows[0].n;
  if (await countDay("2026-12-17") !== 0 || mails.length !== 1) defects.push("orphaned report after insertion failed");
  await client.query("DROP TRIGGER reject_notice ON lukas_meldungen");
  // A trigger can silently suppress a write or change a value without raising.
  // Neither an email nor tomorrow's duplicate check may rely on a partial pair.
  const unconfirmed = [];
  let faultIndex = 0;
  for (const [phase, impact] of [
    ["report", "RETURN NULL;"],
    ["report", "NEW.text='changed';"],
    ["report", "NEW.tag=NEW.tag+1;"],
    ["notice", "RETURN NULL;"],
    ["notice", "NEW.text='unrelated';"],
    ["notice", "NEW.betreff='unrelated';"],
    ["notice", "NEW.status='erledigt';"],
    ["notice", "NEW.antwort='invented';"],
    ["notice", "NEW.dringend=true;"],
  ]) {
    const day = 1 + faultIndex++;
    const instant = new Date(Date.UTC(2027, 4, day * 2, 10));
    const iso = m.tagInDeutschland(instant, -1);
    const table = phase === "report" ? "lukas_tagesberichte" : "lukas_meldungen";
    await client.query(`CREATE FUNCTION alter_pair() RETURNS trigger AS $$
      BEGIN ${impact} RETURN NEW; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER alter_pair BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION alter_pair()`);
    let rejected = false;
    const sent = [];
    const snapshots = async () => (await client.query(`SELECT
      (SELECT count(*) FROM lukas_tagesberichte) AS reports,
      (SELECT count(*) FROM lukas_meldungen) AS notices`)).rows[0];
    const before = await snapshots();
    try {
      await m.tagesberichtFaellig(instant, m.pool, async (...v) => sent.push(v));
    } catch { rejected = true; }
    finally {
      await client.query("DROP TRIGGER alter_pair ON " + table + "; DROP FUNCTION alter_pair()");
    }
    const after = await snapshots();
    if (!rejected || sent.length || await countDay(iso) || before.reports !== after.reports || before.notices !== after.notices) {
      unconfirmed.push([phase, impact]);
    }
  }
  assert.deepEqual(unconfirmed, [], "unconfirmed reports or notices were retained");
  console.log("Verified nine silent write failures without orphaned reports, phantom replies or emails.");
  // Five independent Node processes, each with a separate pool, all pass
  // the existing-report read before any is allowed to insert.
  const worker = String.raw`
    const reports = await import(process.argv[1]);
    const messages = [];
    const query = async (text, args) => {
      const result = await reports.pool.query(text, args);
      if (text.startsWith("SELECT 1 FROM lukas_tagesberichte")) {
        const ready = new Promise(resolve => process.once("message", resolve));
        process.send("ready");
        await ready;
      }
      return result;
    };
    try {
      const text = await reports.tagesberichtFaellig(new Date(process.argv[2]),
        { query, connect: () => reports.pool.connect() }, async (...args) => { messages.push(args); });
      process.send({ written: !!text, messages });
    } finally {
      await reports.pool.end();
      process.disconnect();
    }
  `;
  const contenders = [];
  let ready = 0;
  const race = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", worker, pathToFileURL(out).href, rejected.toISOString()],
      { stdio: ["ignore", "ignore", "inherit", "ipc"], timeout: 30000 });
    contenders.push(child);
    let response;
    child.on("error", reject);
    child.on("message", result => {
      if (result === "ready") {
        if (++ready === 5) for (const runner of contenders) runner.send("go");
      } else response = result;
    });
    child.on("close", code => {
      if (code !== 0 || !response) return reject(new Error("Local report writer failed"));
      resolve(response);
    });
  });
  const restarts = await Promise.all(Array.from({ length: 5 }, race));
  assert.equal(ready, 5);
  for (const result of restarts) mails.push(...result.messages);
  if (restarts.filter(result => result.written).length !== 1 || mails.length !== 2 ||
      (await client.query("SELECT id FROM lukas_meldungen WHERE betreff='Tagesbericht 17.12.2026'")).rowCount !== 1)
    defects.push("missed or duplicated report after a restart");
  const skipped = new Date("2026-12-19T07:30:00Z");
  for (const mode of ["off", "false", "0", "no", "AUS", "aus"]) {
    process.env.LUKAS_TAGESBERICHT = mode;
    if (await m.tagesberichtFaellig(skipped, m.pool, mail)) defects.push("disabled report sent");
  }
  delete process.env.LUKAS_TAGESBERICHT;
  for (const [index, hour] of ["NaN", "7.5", "-1", "25", "0x0"].entries()) {
    process.env.LUKAS_TAGESBERICHT_STUNDE = hour;
    if (await m.tagesberichtFaellig(new Date(Date.UTC(2026, 11, 20 + index, 2)), m.pool, mail))
      defects.push("invalid hour sent early " + hour);
  }
  delete process.env.LUKAS_TAGESBERICHT_STUNDE;
  // A change to the installation language does not invalidate older reports.
  process.env.LUKAS_DAILY_REPORT_LANGUAGE = "en";
  const english = await m.tagesberichtFaellig(new Date("2026-12-25T09:00:00Z"), m.pool, mail);
  const englishId = (await client.query("SELECT id FROM lukas_meldungen WHERE betreff='Daily report 2026-12-24'")).rows[0]?.id;
  if (!english?.startsWith("Daily report for 2026-12-24\n") || !english.includes("No numeric claims flagged")
      || !english.includes("Model calls") || /FREELING|Abandonment|MODELLAUFRUFE|keine/i.test(english)
      || mails.at(-1)?.[1] !== "Lukas: Daily report 2026-12-24") defects.push("missing English report");
  const full = await m.erstelleTagesbericht(TAG);
  if (!full.includes("Approvals") || !full.includes("1 successful") || !full.includes("1 uncertain")
      || !full.includes("1,500 input") || !full.includes("300 output")
      || !full.includes("800 Euro") || !full.includes("12 website chat replies") || full.includes("Abandonment"))
    defects.push("untranslated totals");
  const inEnglish = m.reportFacts({ betreff: "Daily report " + TAG, text: full });
  if (JSON.stringify({ ...inEnglish, notes: inEnglish?.notes.length }) !== JSON.stringify({ ...facts, notes: 2 })) defects.push("numbers of the English report");
  delete process.env.LUKAS_DAILY_REPORT_LANGUAGE;
  if (!englishId || !await m.markReportRead(englishId) || await m.markReportRead(englishId))
    defects.push("English report cannot be marked read exactly once");
  if (defects.length) console.error("Daily report defects", JSON.stringify(defects));
  assert.deepEqual(defects, []);
  console.log("Verified Berlin calendar boundaries, atomic notices, five competing workers, off switches and English reports.");

  // A copied title in a different language cannot turn a notification
  // into a report. A lost provider response must not trigger resubmission.
  const mixed = await client.query(
    "INSERT INTO lukas_meldungen(betreff,text) VALUES ('Daily report 2026-12-16',$1) RETURNING id", [text]);
  assert.equal(await m.markReportRead(mixed.rows[0].id), false);
  let attempts = 0;
  const lost = async () => { attempts++; throw new Error("synthetic delivery status unknown"); };
  const morning = new Date("2026-12-27T06:00:00Z");
  process.env.LUKAS_TAGESBERICHT_STUNDE = "07";
  assert.ok(await m.tagesberichtFaellig(morning, m.pool, lost));
  assert.equal(await m.tagesberichtFaellig(morning, m.pool, lost), null);
  assert.equal(attempts, 1);
  assert.equal(await countDay("2026-12-26"), 1);
  assert.equal((await client.query("SELECT id FROM lukas_meldungen WHERE betreff='Tagesbericht 26.12.2026'")).rowCount,1);
  delete process.env.LUKAS_TAGESBERICHT_STUNDE;
  console.log("Verified mixed-title refusal, leading-zero hour and unknown email delivery without retries.");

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
  assert.ok(!(await m.readEnquiries()).includes("private test"));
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

  // Recording from ongoing operations. These helpers deliberately return
  // immediately. Capture the actual pg promises without changing their SQL.
  const snapshot = async () => {
    const { rows } = await client.query(`
      SELECT (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date::text AS day,
             coalesce(json_object_agg(tag::text,antworten),'{}') AS counts
      FROM lukas_kanal_antworten WHERE kanal='web'`);
    return rows[0];
  };
  const initial = await snapshot();
  const writes = [];
  const originalQuery = m.pool.query;
  try {
    m.pool.query = function (...args) {
      const result = originalQuery.apply(this,args);
      writes.push(result);
      return result;
    };
    m.zaehleAntwort("web");
    m.zaehleAntwort("web");
    m.merkeFund("web", { satz: "Nur heute 20 % günstiger.", fehlend: ["20"] }, true);
  } finally {
    m.pool.query = originalQuery;
  }
  const done = await Promise.all(writes);
  assert.deepEqual(done.map(row => row.rowCount),[1,1,1],"Two counter writes and one finding must commit");
  const final = await snapshot();
  // Count increments even if a fixture uses today's date or midnight falls
  // between the two commits. No other Berlin calendar day may change.
  let increment = 0;
  for (const day of new Set([...Object.keys(initial.counts),...Object.keys(final.counts)])) {
    const delta = (final.counts[day] ?? 0) - (initial.counts[day] ?? 0);
    if (day === initial.day || day === final.day) {
      assert.ok(delta >= 0);
      increment += delta;
    } else assert.equal(delta,0,"Unexpected web response date");
  }
  assert.equal(increment,2,"Missing committed web response");
  assert.equal((await client.query("SELECT count(*)::int n FROM lukas_faktenpruefung WHERE satz LIKE 'Nur heute%' AND ersetzt")).rows[0].n, 1);

  console.log("PASS Daily Report (PostgreSQL): Daily Border Berlin, Actions/Approvals/Canals/Funds/Consumption, Hour, exactly one report at two instances, Message and Mail, Capture");
} catch (e) {
  console.error("Test failed", e?.message); console.error(String(e?.stack).split("\n").filter((l) => l.includes(" at ")).slice(0, 3).join("\n")); process.exitCode = 1;
} finally {
  server?.close();
  if (m) await m.pool.end().catch(() => {});
  if (client) await client.end().catch(() => {});
  try { await fixture?.close(); } finally { await rm(dir, { recursive: true, force: true }); }
}
