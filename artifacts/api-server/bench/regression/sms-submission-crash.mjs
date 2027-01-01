// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Crash a real sender at the provider boundary. The gateway is a local
 * counter and never touches a network, carrier account or production data. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const mode = process.argv[2];
const target = "+49123456789";
const stages = ["lost", "accepted", "uncertain", "read-before-recovery", "refused"];
const outages = ["suppressed-timeout", "suppressed-refusal"];
const message = stage => "private fixture " + stage;
const flags = { DATABASE_POOL_MAX: "4", CLICKSEND_USERNAME: "dummy", CLICKSEND_API_KEY: "fixture" };
const worker = (url, name, signal = null) =>
  runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), name], { flags, signal });
const binding = `SELECT s.id, s.action_id, s.status AS submission, s.delivery_state,
    s.delivery_notice_id, s.anbieter_id, a.status AS outcome, a.dispatch_phase
    FROM lukas_sms s JOIN lukas_aktionen a ON a.id=s.action_id WHERE s.text=$1`;

if (!mode) {
  await withPostgres(async (db, url) => {
    await db.query("CREATE TABLE gateway_attempts (stage text NOT NULL)");
    for (const stage of stages) {
      worker(url, stage, "SIGKILL");
      const rows = (await db.query(binding, [message(stage)])).rows;
      assert.equal(rows.length, 1);
      const entry = rows[0];
      assert.equal(entry.outcome, "reserviert");
      assert.equal(entry.dispatch_phase, "handed_off");
      assert.equal(entry.submission, stage === "lost" ? "offen" :
        stage === "accepted" ? "SUCCESS" : stage === "refused" ? "INVALID_RECIPIENT" : "uncertain");
      assert.equal(Boolean(entry.delivery_notice_id), !["lost", "accepted"].includes(stage));
      if (stage === "read-before-recovery") worker(url, "read");
      console.log("PASS stopped before ledger close", stage);
    }
    await db.query(`CREATE FUNCTION suppress_sms_notice() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.betreff LIKE 'SMS #%' THEN RETURN NULL; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER suppress_sms_notice BEFORE INSERT ON lukas_meldungen
      FOR EACH ROW EXECUTE FUNCTION suppress_sms_notice()`);
    for (const stage of outages) {
      worker(url, stage);
      const entry = (await db.query(binding, [message(stage)])).rows[0];
      assert.equal(entry.outcome, stage === "suppressed-timeout" ? "unklar" : "fehlgeschlagen");
      assert.equal(entry.delivery_notice_id, null);
    }
    await db.query("DROP TRIGGER suppress_sms_notice ON lukas_meldungen; DROP FUNCTION suppress_sms_notice()");
    // No reliable action binding exists for this historical message.
    await db.query(`INSERT INTO lukas_sms (nummer,text,status)
      VALUES ($1,'historical','uncertain'),($1,'unrelated','offen')`, [target]);
    const result = worker(url, "restart");
    assert.ok(result.includes("PASS restarted sender"));
    for (const line of result.split("\n").filter(s=>s.startsWith("PASS"))) console.log(line);
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, flags, { DATABASE_URL: url.href, NODE_ENV: "production", LUKAS_BACKGROUND_PAUSED: "true" });
  const pg = (await import("pg")).default;
  const { pool } = await import("@workspace/db");
  const { markiereVerwaisteAktionen: recover, reviewOutcome, chatReviews, listeAktionen: actions } =
    await import("../../src/lib/action-ledger.ts");
  const { markSmsAlertRead } = await import("../../src/lib/sms-delivery.ts");
  const { sendeSms: submit } = await import("../../src/lib/sms.ts");
  const q = (query, values) => pool.query(query, values);
  const state = async stage => (await q(binding, [message(stage)])).rows[0];
  const count = async () => (await q("SELECT count(*)::int AS n FROM gateway_attempts")).rows[0].n;
  const notices = async () => (await q("SELECT * FROM lukas_meldungen ORDER BY id")).rows;
  const send = (stage, source = "dashboard") => submit({ an: target, text: message(stage), quelle: source });
  const signals = [];
  globalThis.fetch = async (input, init) => {
    signals.push(input);
    assert.ok(stages.includes(mode) || outages.includes(mode), "recovery contacted a provider");
    assert.equal(input, "https://rest.clicksend.com/v3/sms/send");
    assert.equal(init.method, "POST");
    const [{ to, body }] = JSON.parse(init.body).messages;
    assert.equal(to, target);
    assert.equal(body, message(mode));
    await q("INSERT INTO gateway_attempts VALUES ($1)", [mode]);
    if (mode === "lost") process.kill(process.pid, "SIGKILL");
    if (["refused", "suppressed-refusal"].includes(mode))
      return Response.json({ response_code: "INVALID_RECIPIENT" }, { status: 400 });
    if (mode !== "accepted") throw new DOMException("unavailable", "TimeoutError");
    return Response.json({ response_code: "SUCCESS", data: {
      messages: [{ to, status: "SUCCESS", message_id: "fixture-reference" }],
    } });
  };
  try {
    if (mode === "read") {
      const row = await state("read-before-recovery");
      assert.equal(await markSmsAlertRead(row.delivery_notice_id), true);
    } else if (mode === "restart") {
      const attempts = stages.length + outages.length;
      assert.equal(await count(), attempts);
      const original = new Map();
      for (const scenario of stages.concat(outages)) original.set(scenario, await state(scenario));
      const fault = original.get("lost").id;
      await q(`CREATE FUNCTION suppress_link() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.id=${fault} THEN RETURN NULL; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER suppress_link BEFORE UPDATE OF delivery_notice_id ON lukas_sms
          FOR EACH ROW EXECUTE FUNCTION suppress_link()`);
      try {
        const recovered = await Promise.all([recover(), recover(), recover()]);
        assert.equal(recovered.reduce((a,b) => a+b, 0), stages.length);
        assert.equal(await recover(), 0);
        const pending = await state("lost");
        assert.equal(pending.outcome, "unklar", "a failed link must not undo the hold");
        assert.equal(pending.delivery_notice_id, null);
        assert.equal((await notices()).length, attempts - 1);
        assert.ok((await state("accepted")).delivery_notice_id, "one bad link cannot poison a batch");
        assert.ok((await state("suppressed-refusal")).delivery_notice_id);
      } finally {
        await q("DROP TRIGGER suppress_link ON lukas_sms; DROP FUNCTION suppress_link()");
      }
      console.log("PASS concurrent recovery keeps the hold and other alerts through a partial database failure");
      assert.equal(await recover(), 0);
      const held = await actions("unklar", 50);
      assert.equal(held.length, attempts - 1);
      await q("UPDATE lukas_sms SET created_at=now()-interval '65 minutes'");
      const issues = [];
      const currentNotices = await notices();
      for (const scenario of stages.concat(outages)) {
        const row = await state(scenario);
        const initial = original.get(scenario);
        if (scenario !== "suppressed-refusal") {
          assert.equal(row.outcome, "unklar");
          assert.equal(held.find(a=>a.id===row.action_id)?.smsId, row.id);
          for (const source of ["dashboard", "lukas"]) assert.equal((await send(scenario, source)).ok, false);
        } else {
          assert.equal(row.outcome, "fehlgeschlagen");
        }
        assert.equal(row.anbieter_id, initial.anbieter_id);
        assert.equal(row.delivery_state, null);
        assert.equal(row.submission, initial.submission);
        const expected = currentNotices.filter(m => m.id === row.delivery_notice_id && m.betreff === "SMS #" + row.id);
        if (expected.length !== 1) {
          issues.push("missing notice " + scenario);
          continue;
        }
        const item = expected[0];
        assert.equal(item.dringend, true);
        assert.equal(item.antwort, null);
        assert.doesNotMatch(JSON.stringify(item), /private fixture|fixture-reference|49123456789|INVALID_RECIPIENT/);
        if (initial.delivery_notice_id) assert.equal(item.id, initial.delivery_notice_id);
        if (scenario === "read-before-recovery") assert.equal(item.status, "erledigt");
        else assert.equal(await markSmsAlertRead(item.id), true);
        if (row.outcome === "unklar") {
          assert.equal((await state(scenario)).outcome, "unklar");
          assert.equal(await reviewOutcome(row.action_id, row.id + 1), "conflict");
        }
      }
      assert.equal(await count(), attempts);
      assert.deepEqual(signals, []);
      console.log("PASS elapsed time and source changes cannot retry an interrupted SMS");
      if (currentNotices.length !== attempts) issues.push("expected " + attempts + " notices, found " + currentNotices.length);
      const generic = currentNotices.filter(m => !m.betreff.startsWith("SMS #"));
      if (generic.length) issues.push("unexpected generic notices " + generic.length);
      assert.deepEqual(issues, []);
      assert.equal(await recover(), 0);
      assert.equal((await notices()).length, attempts);
      assert.ok((await notices()).every(m => m.status === "erledigt"));
      const conversation = (await q("INSERT INTO lukas_conversations (title) VALUES ('fixture') RETURNING id")).rows[0].id;
      const [first, ...others] = held;
      await q("UPDATE lukas_aktionen SET unterhaltung=$1 WHERE id=$2", [conversation, first.id]);
      const cards = await chatReviews(conversation);
      assert.equal(cards.length, 1);
      const { id, revision, tool, smsId } = cards[0];
      assert.deepEqual(Object.keys(cards[0]).sort(), ["conversation", "createdAt", "id", "revision", "smsId", "tool"]);
      assert.equal(smsId, first.smsId);
      const choice = { conversation, revision, tool, outcome: "absent" };
      for (const changed of [{conversation: conversation + 1}, {revision: "stale"}, {tool: "browser_do"}])
        assert.equal(await reviewOutcome(id, smsId, {...choice, ...changed}), "missing");
      assert.equal(await reviewOutcome(id, null, choice), "conflict");
      const decisions = await Promise.all([reviewOutcome(id, smsId, choice), reviewOutcome(id, smsId, choice)]);
      assert.deepEqual(decisions.sort(), ["missing", "reviewed"]);
      assert.deepEqual(await chatReviews(conversation), []);
      for (const item of others) assert.equal(await reviewOutcome(item.id, item.smsId), "reviewed");
      assert.equal((await actions("unklar", 50)).length, 0);
      assert.equal(await count(), attempts);
      assert.deepEqual(signals, []);
      console.log("PASS restarted sender: five process deaths, two notification outages, seven exact links, no replay");
      const legacy = await q(`INSERT INTO lukas_aktionen
        (werkzeug,fingerabdruck,status,prozess,updated_at,dispatch_phase)
        VALUES ('send_sms','legacy','reserviert','earlier-process',now()-interval '2 hours','handed_off')
        RETURNING id`);
      assert.equal(await recover(), 1);
      assert.equal(await recover(), 0);
      const old = (await actions("unklar", 50))[0];
      assert.equal(old.id, legacy.rows[0].id);
      assert.equal(old.smsId, null);
      const fallback = (await notices()).filter(item => item.status==="offen");
      assert.equal(fallback.length, 1);
      assert.equal(fallback[0].betreff, "Aktion " + old.id + " unklar");
      assert.equal(await reviewOutcome(old.id, null), "reviewed");
      assert.equal(await count(), attempts);
      assert.deepEqual(signals, []);
      console.log("PASS an unlinked interruption retains a single generic warning and no inferred binding");
      // An outage affecting an entire older batch must not hide newer warnings.
      const backlog = await q(`WITH actions AS (
          INSERT INTO lukas_aktionen (werkzeug,fingerabdruck,status,dispatch_phase)
          SELECT 'send_sms','outage-'||n,'unklar','handed_off' FROM generate_series(1,111) AS n
          RETURNING id
        )
        INSERT INTO lukas_sms(nummer,text,status,action_id)
          SELECT $1,'outage','uncertain',id FROM actions RETURNING id`, [target]);
      const firstHundred = backlog.rows.map(r => r.id).sort((a,b) => a-b).at(99);
      assert(Number.isInteger(firstHundred));
      await q(`CREATE FUNCTION stale_link() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.id<=${firstHundred} THEN RETURN NULL; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER stale_link BEFORE UPDATE OF delivery_notice_id ON lukas_sms
          FOR EACH ROW EXECUTE FUNCTION stale_link()`);
      const repaired = async () => (await q(`SELECT COUNT(DISTINCT delivery_notice_id)::int AS count
        FROM lukas_sms WHERE text='outage'`)).rows[0].count;
      try {
        assert.equal(await recover(), 0);
        assert.equal(await repaired(), 11, "a stuck batch must not hide newer alerts");
        assert.equal((await notices()).length, attempts + 1 + 11);
      } finally {
        await q("DROP TRIGGER stale_link ON lukas_sms; DROP FUNCTION stale_link()");
      }
      assert.equal(await recover(), 0);
      assert.equal(await repaired(), 111);
      assert.equal(await recover(), 0);
      assert.equal((await notices()).length, attempts + 1 + 111);
      assert.equal(await count(), attempts);
      assert.deepEqual(signals, []);
      console.log("PASS a blocked batch cannot hide newer SMS alerts and all 111 recover when storage returns");
    } else {
      assert.ok(stages.includes(mode) || outages.includes(mode));
      if (stages.includes(mode)) {
        const execute = pg.Client.prototype.query;
        pg.Client.prototype.query = function (statement, ...args) {
          const text = typeof statement === "string" ? statement : statement?.text ?? "";
          if (/^\s*update\s+"?lukas_aktionen"?\s+set\b[\s\S]*ergebnis/i.test(text))
            process.kill(process.pid, "SIGKILL");
          return execute.call(this, statement, ...args);
        };
      }
      const result = await send(mode);
      assert.ok(outages.includes(mode), "expected process termination");
      assert.equal(result.ok, false);
      assert.equal(signals.length, 1);
    }
  } finally {
    await pool.end();
  }
}
