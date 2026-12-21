// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"]);
    const summary = report.split("\n").filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const { default: express } = await import("express");
    const { once } = await import("node:events");
    const operator = "fixture-dashboard";
    const token = "test-only-private-receipt-token-01";
    Object.assign(process.env, {
      LUKAS_API_TOKEN: operator,
      CLICKSEND_USERNAME: "dummy",
      CLICKSEND_API_KEY: "testing-only",
      LUKAS_LAENDERVORWAHL: "+49",
      LUKAS_DAILY_REPORT_LANGUAGE: "en",
    });
    const { default: phone, telefonWebhookRouter: hook } = await import("../../src/routes/phone.ts");
    const { default: inbox } = await import("../../src/routes/lukas.ts");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const { sendeSms: submit } = await import("../../src/lib/sms.ts");
    const { klaereAktion: review } = await import("../../src/lib/action-ledger.ts");
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }), hook, lukasAuth, phone, inbox);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port;
    const http = globalThis.fetch;
    const post = (path, body = {}, access = operator, form = false) =>
      http(url + path, {
        method: "POST",
        headers: {
          ...(access ? { Authorization: "Bearer " + access } : {}),
          "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
        },
        body: form ? new URLSearchParams(body) : JSON.stringify(body),
      });
    const get = () => http(url + "/lukas/sms", { headers: { Authorization: "Bearer " + operator } });
    const webhook = (payload, secret = token, form = false) =>
      post("/sms/delivery?token=" + encodeURIComponent(secret), payload, "", form);
    const checkManual = (id, auth = operator) => post("/lukas/sms/" + id + "/delivery", {}, auth);
    const number = "+49123456781";
    const send = (text, quelle = "dashboard", an = number) => submit({ an, quelle, text });
    const calls = [],
      reads = [],
      badRequests = [];
    const submissions = new Map();
    const row = async (text) => (await q("SELECT * FROM lukas_sms WHERE text=$1", [text])).rows[0];
    const alerts = async () => (await q("SELECT * FROM lukas_meldungen ORDER BY id")).rows;
    const now = Math.floor(Date.now() / 1000);
    let response = () => new Response(null, { status: 404 });
    globalThis.fetch = async (target, options) => {
      try {
        assert.equal(options.redirect, "error");
        assert.equal(
          options.headers.Authorization,
          "Basic " + Buffer.from("dummy:testing-only").toString("base64"),
        );
        assert.ok(options.signal);
        const base = "https://rest.clicksend.com/v3/sms/";
        if (target === base + "send") {
          assert.equal(options.method, "POST");
          const [{ to, body, custom_string }] = JSON.parse(options.body).messages;
          const message_id = "demo-ref-" + (calls.length + 1);
          calls.push(body);
          submissions.set(body, { to, message_id, custom_string });
          if (body === "review-now") throw new DOMException("uncertain", "TimeoutError");
          const ack = { to, message_id, status: "SUCCESS" };
          if (body === "array-recipient")
            return Response.json({ data: { messages: [{ ...ack, to: [to] }] } });
          if (body === "array-reference")
            return Response.json({ data: { messages: [{ ...ack, message_id: [message_id] }] } });
          if (body === "wrong-status")
            return Response.json({ http_code: 500, response_code: "SUCCESS", data: { messages: [ack] } });
          if (body === "other-submission")
            return Response.json({ data: { messages: [{ ...ack, custom_string: "other-1" }] } });
          if (body === "wrong-channel")
            return Response.json({ data: { messages: [{ ...ack, message_type: "mms" }] } });
          if (body === "body-mismatch")
            return Response.json({ data: { messages: [{ ...ack, body: "changed text" }] } });
          if (body === "timeout") throw new DOMException("uncertain", "TimeoutError");
          if (body === "refused")
            return Response.json({ response_code: "INVALID_RECIPIENT" }, { status: 400 });
          return Response.json({
            response_code: "SUCCESS",
            data: { messages: [{ to, status: "SUCCESS", message_id }] },
          });
        }
        const id = target.slice((base + "receipts/").length);
        assert.equal(target, base + "receipts/" + id);
        assert.match(id, /^demo-ref-\d+$/);
        assert.equal(options.method, "GET");
        assert.equal(options.body, undefined);
        reads.push(id);
        return response(id);
      } catch (error) {
        if (error.name !== "TimeoutError") badRequests.push(error.message);
        throw error;
      }
    };
    const envelope = (data) => Response.json({ http_code: 200, response_code: "SUCCESS", data });
    const receipt = (text, status_code, extra = {}) => ({
      ...submissions.get(text),
      message_type: "sms",
      status_code,
      error_code: 0,
      timestamp_send: now - 8,
      timestamp: now,
      ...extra,
    });
    const setReceipt = (text, code, extra) => {
      response = () => envelope(receipt(text, code, extra));
    };
    try {
      await check("an accepted submission has no delivery proof", async () => {
        const first = await post("/lukas/sms", { an: number, text: "one" });
        assert.equal(first.status, 200);
        const history = await (await get()).json();
        assert.equal(history.nachrichten[0].status, "SUCCESS");
        assert.equal(history.nachrichten[0].deliveryState, null);
        assert.ok(!JSON.stringify(history).includes("testing-only"));
        assert.equal(reads.length, 0);
      });
      await check("one attempt for simultaneous or alternating dashboard and agent sends", async () => {
        for (const [a, b] of [
          ["dashboard", "lukas"],
          ["lukas", "dashboard"],
        ]) {
          assert.ok((await send(a, a)).ok);
          assert.equal((await send(" " + a + " ", b, "0123456781")).wiederholung, true);
          assert.equal(calls.filter((x) => x === a).length, 1);
        }
        await Promise.all(Array.from({ length: 14 }, (_, i) => send("race", i % 2 ? "dashboard" : "lukas")));
        assert.equal(calls.filter((x) => x === "race").length, 1);
        assert.equal((await send("one")).wiederholung, true);
        assert.equal((await send("one", "lukas", "+49123456782")).wiederholung, undefined);
        assert.equal(calls.filter((x) => x === "one").length, 2);
        await send("later");
        await q("UPDATE lukas_sms SET created_at=now()-interval '301 seconds' WHERE text='later'");
        assert.ok((await send("later")).ok);
        assert.equal(calls.filter((x) => x === "later").length, 2);
      });
      await check(
        "a timeout survives the five-minute window, alert acknowledgement cannot retry or release it",
        async () => {
          assert.equal((await send("timeout")).status, "uncertain");
          await q("UPDATE lukas_sms SET created_at=now()-interval '1 hour' WHERE text='timeout'");
          assert.equal((await send("timeout", "lukas")).status, "uncertain");
          const held = await q("SELECT id FROM lukas_aktionen WHERE werkzeug='send_sms' AND status='unklar'");
          assert.equal(held.rowCount, 1);
          const current = await row("timeout");
          assert.ok(current.delivery_notice_id);
          assert.equal((await checkManual(current.id)).status, 409);
          const acknowledge = () => post("/lukas/meldungen/" + current.delivery_notice_id + "/read");
          assert.equal((await acknowledge()).status, 200);
          assert.equal((await acknowledge()).status, 409);
          assert.equal((await send("timeout")).status, "uncertain");
          assert.equal((await alerts())[0].antwort, null);
          assert.equal(await review(held.rows[0].id), true);
          assert.equal(await review(held.rows[0].id), false);
          assert.equal(calls.filter((x) => x === "timeout").length, 1);
        },
      );
      await check(
        "rejected SMS raises an urgent alert with no phone number, text or credentials",
        async () => {
          assert.equal((await send("refused")).status, "INVALID_RECIPIENT");
          const alert = (await alerts()).at(-1);
          assert.equal(alert.id, (await row("refused")).delivery_notice_id);
          assert.ok(alert.dringend && alert.status === "offen");
          assert.doesNotMatch(JSON.stringify(alert), /49123456781|refused|demo-ref|testing-only|dummy/);
        },
      );
      await send("confirmed");
      const accepted = await row("confirmed");
      const id = accepted.id,
        ref = accepted.anbieter_id;
      const hint = { message_id: ref, status_code: 201, error_text: "forged" };
      await check(
        "webhook disabled by default, strong distinct token required, operator checks private",
        async () => {
          assert.equal((await checkManual(id, "")).status, 401);
          assert.equal((await webhook(hint)).status, 404);
          process.env.LUKAS_CLICKSEND_RECEIPT_TOKEN = "short";
          assert.equal((await webhook(hint, "short")).status, 404);
          process.env.LUKAS_CLICKSEND_RECEIPT_TOKEN = token;
          assert.equal((await webhook(hint, operator)).status, 401);
          assert.equal((await webhook({ message_id: [ref] })).status, 400);
          assert.equal((await webhook({ message_id: ".." })).status, 400);
          assert.equal((await webhook({ message_id: "nonexistent" })).status, 204);
          assert.equal(reads.length, 0);
        },
      );
      process.env.LUKAS_CLICKSEND_RECEIPT_TOKEN = token;
      await check("a webhook cannot claim delivery, only a direct provider report counts", async () => {
        setReceipt("confirmed", 200, { status_text: "Sent", timestamp: now - 4 });
        assert.equal((await webhook(hint, token, true)).status, 204);
        assert.equal(reads.at(-1), ref);
        assert.equal((await row("confirmed")).delivery_state, "pending");
        setReceipt("confirmed", "300", { status_text: "Failed", error_code: 42, timestamp: now - 2 });
        assert.equal((await checkManual(id)).status, 200);
        assert.equal((await row("confirmed")).delivery_code, 300);
        assert.equal((await row("confirmed")).delivery_notice_id, null);
        setReceipt("confirmed", 201, { status_text: "Sent", error_text: "Message delivered to the handset" });
        assert.equal((await webhook({ message_id: ref, status_code: 301 })).status, 204);
        const delivered = await row("confirmed");
        assert.equal(delivered.delivery_state, "delivered");
        assert.equal(delivered.status, "SUCCESS");
        assert.equal(delivered.delivery_at.getTime(), now * 1000);
        assert.equal(delivered.delivery_notice_id, null);
      });
      await check("malformed, stale, conflicting and unrelated receipts never confirm delivery", async () => {
        await send("invalid");
        const saved = await row("invalid");
        for (const extra of [
          { message_id: ref },
          { message_type: "mms" },
          { to: "+49123456782" },
          { to: [number] },
          { custom_string: "lukas-9999" },
          { status_code: 202 },
          { status_code: true },
          { status_code: "201.0" },
          { status_text: "FAILED" },
          { status_text: "QUEUED" },
          { error_code: 1 },
          { error_text: "undelivered" },
          { timestamp: null },
          { timestamp: now - 1000 },
          { timestamp: now + 1000 },
          { timestamp_send: now - 1000 },
        ]) {
          setReceipt("invalid", 201, extra);
          assert.equal((await checkManual(saved.id)).status, 503, JSON.stringify(extra));
        }
        const report = receipt("invalid", 201);
        for (const data of [
          { data: report },
          { response_code: "FAILED", data: report },
          { response_code: "SUCCESS", data: [report] },
          { response_code: "SUCCESS", data: report, http_code: 400 },
          { note: "a".repeat(33000), response_code: "SUCCESS", data: report },
        ]) {
          response = () => Response.json(data);
          assert.equal((await checkManual(saved.id)).status, 503);
        }
        response = () => new Response("private response", { status: 404 });
        assert.deepEqual(await (await checkManual(saved.id)).json(), { result: "no-report" });
        response = () => Promise.reject(new Error("never expose this content"));
        assert.deepEqual(await (await checkManual(saved.id)).json(), { result: "unavailable" });
        assert.equal((await row("invalid")).delivery_state, null);
      });
      await check("pending or stale reports cannot revoke confirmed delivery", async () => {
        for (const [code, timestamp] of [
          [301, now - 1],
          [300, now + 1],
          [200, now + 2],
          [201, now],
        ]) {
          setReceipt("confirmed", code, { timestamp });
          assert.deepEqual(await (await checkManual(id)).json(), { result: "unchanged" });
        }
        assert.equal((await row("confirmed")).delivery_state, "delivered");
        setReceipt("confirmed", 301, { timestamp: now + 1 });
        assert.equal((await checkManual(id)).status, 200);
        assert.equal((await row("confirmed")).delivery_state, "conflict");
        assert.ok((await row("confirmed")).delivery_notice_id);
        setReceipt("confirmed", 201, { timestamp: now + 2 });
        assert.equal((await checkManual(id)).status, 200);
        assert.equal((await row("confirmed")).delivery_state, "conflict");
      });
      await check("a missing or expired delivery receipt proves neither success nor failure", async () => {
        await send("expired");
        const previous = await row("expired");
        setReceipt("expired", 301, { status_text: "Failed", error_text: "Message delivery receipt expired" });
        assert.equal((await checkManual(previous.id)).status, 200);
        const expired = await row("expired");
        assert.equal(expired.delivery_state, "unconfirmed");
        assert.ok(expired.delivery_notice_id);
        setReceipt("expired", 201, {
          timestamp: now + 1,
          timestamp_send: null,
          custom_string: null,
          to: undefined,
        });
        assert.equal((await checkManual(previous.id)).status, 200);
        assert.equal((await row("expired")).delivery_state, "delivered");
      });
      await check(
        "retries and concurrent callbacks cause one notice, a separate read never reopens a dispatch",
        async () => {
          await send("hard-failure", "lukas");
          const previous = await row("hard-failure");
          const before = (await alerts()).length;
          const initialWrites = calls.length;
          const hint = { message_id: previous.anbieter_id };
          const beforeReads = reads.length;
          let release, started;
          const pause = new Promise((resolve) => {
            release = resolve;
          });
          const fetched = new Promise((resolve) => {
            started = resolve;
          });
          response = async () => {
            started();
            await pause;
            return envelope(
              receipt("hard-failure", 301, {
                status_text: "Failed",
                error_text: "Recipient blocked by network",
              }),
            );
          };
          const first = webhook(hint);
          await Promise.race([
            fetched,
            first.then(() => {
              throw new Error("missing provider GET");
            }),
          ]);
          const concurrent = Promise.all(Array.from({ length: 10 }, () => webhook(hint)));
          await new Promise((resolve) => setTimeout(resolve, 120));
          release();
          assert.equal((await first).status, 204);
          assert.ok((await concurrent).every((r) => r.status === 204));
          assert.ok(reads.length - beforeReads < 11);
          assert.equal((await webhook(hint)).status, 204);
          const saved = await row("hard-failure");
          assert.equal(saved.delivery_state, "failed");
          assert.equal(saved.status, "SUCCESS");
          assert.equal((await alerts()).length, before + 1);
          assert.equal((await alerts()).at(-1).id, saved.delivery_notice_id);
          assert.doesNotMatch(
            JSON.stringify((await alerts()).at(-1)),
            /blocked|49123456781|hard-failure|demo-ref/,
          );
          assert.equal((await send("hard-failure")).wiederholung, true);
          assert.equal((await post("/lukas/meldungen/" + saved.delivery_notice_id + "/read")).status, 200);
          assert.equal((await webhook(hint)).status, 204);
          assert.equal((await alerts()).length, before + 1);
          assert.equal(calls.length, initialWrites);
        },
      );
      await check(
        "unavailable inbox rolls a terminal report back and leaves the original send untouched",
        async () => {
          await send("atomic");
          const submitted = await row("atomic");
          const writes = calls.length;
          await q(`CREATE FUNCTION reject_alert() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'injected alert outage'; END; $$;
          CREATE TRIGGER reject_sms_notice BEFORE INSERT ON lukas_meldungen FOR EACH ROW EXECUTE FUNCTION reject_alert()`);
          try {
            setReceipt("atomic", 301);
            assert.equal((await checkManual(submitted.id)).status, 503);
            assert.equal((await row("atomic")).delivery_state, null);
            assert.equal((await row("atomic")).delivery_notice_id, null);
            assert.equal(calls.length, writes);
          } finally {
            await q("DROP TRIGGER reject_sms_notice ON lukas_meldungen");
          }
          assert.equal((await checkManual(submitted.id)).status, 200);
          assert.equal((await row("atomic")).delivery_state, "failed");
          assert.equal(calls.length, writes);
        },
      );
      await check(
        "inbound, duplicate, malformed and changed provider references are ineligible",
        async () => {
          await send("ambiguous");
          const sent = await row("ambiguous");
          const beforeReads = reads.length;
          const insert = await q(
            `INSERT INTO lukas_sms (text,nummer,anbieter_id,status,richtung) VALUES
          ('collision',$1,$2,'SUCCESS','raus'), ('incoming',$1,'demo-ref-999','empfangen','rein'),
          ('unsafe',$1,'..','SUCCESS','raus') RETURNING id`,
            [number, sent.anbieter_id],
          );
          for (const item of [sent, ...insert.rows]) assert.equal((await checkManual(item.id)).status, 409);
          assert.equal((await webhook({ message_id: sent.anbieter_id })).status, 204);
          assert.equal(reads.length, beforeReads);
          await send("changed");
          const changed = await row("changed");
          response = async () => {
            await q("UPDATE lukas_sms SET nummer=$1 WHERE id=$2", ["+49123456782", changed.id]);
            return envelope(receipt("changed", 201));
          };
          assert.equal((await checkManual(changed.id)).status, 409);
          assert.equal((await row("changed")).delivery_state, null);
        },
      );
      await check(
        "alerts link to the original SMS only, including entries older than the newest 50",
        async () => {
          await send("verify-link");
          const rejected = await row("verify-link");
          setReceipt("verify-link", 301);
          assert.equal((await checkManual(rejected.id)).status, 200);
          const duplicate = await q(
            `INSERT INTO lukas_meldungen (betreff,text,dringend)
          SELECT betreff,text,dringend FROM lukas_meldungen WHERE id=$1 RETURNING id`,
            [(await row("verify-link")).delivery_notice_id],
          );
          await q(
            `INSERT INTO lukas_sms(nummer,text,richtung,status) SELECT $1,'inbound','rein','empfangen' FROM generate_series(1,51)`,
            [number],
          );
          const original = await row("verify-link");
          const request = async (path) =>
            (await http(url + "/lukas/" + path, { headers: { Authorization: "Bearer " + operator } })).json();
          const history = await request("sms");
          assert.equal(history.nachrichten.length, 50);
          assert.ok(!history.nachrichten.some((entry) => entry.id === original.id));
          const linked = await request("sms?id=" + original.id);
          assert.equal(linked.nachrichten.length, 1);
          assert.equal(linked.nachrichten[0].deliveryState, "failed");
          const list = await request("meldungen");
          assert.equal(list.find((x) => x.id === original.delivery_notice_id)?.smsId, original.id);
          assert.equal(list.find((x) => x.id === original.delivery_notice_id)?.smsStatus, "failed");
          assert.equal(list.find((x) => x.id === duplicate.rows[0].id)?.smsId, undefined);
          assert.equal((await post("/lukas/meldungen/" + duplicate.rows[0].id + "/read")).status, 409);
          const dashboard = await request("wartet");
          assert.ok(dashboard.meldungen.some((m) => m.smsId === original.id));
          assert.equal((await post("/lukas/meldungen/" + original.delivery_notice_id + "/read")).status, 200);
        },
      );
      await check(
        "review within five minutes does not turn a blocked repeat into another unknown send",
        async () => {
          const pending = await send("review-now");
          assert.equal(pending.status, "uncertain");
          const held = await q("SELECT id FROM lukas_aktionen WHERE werkzeug='send_sms' AND status='unklar'");
          assert.equal(held.rowCount, 1);
          assert.equal(await review(held.rows[0].id), true);
          const duplicate = await send("review-now", "lukas");
          assert.equal(duplicate.wiederholung, true);
          assert.equal(calls.filter((x) => x === "review-now").length, 1);
          const unresolved = await q(
            "SELECT id FROM lukas_aktionen WHERE werkzeug='send_sms' AND status='unklar'",
          );
          assert.equal(unresolved.rowCount, 0);
        },
      );
      for (const field of [
        "array-recipient",
        "array-reference",
        "wrong-status",
        "other-submission",
        "wrong-channel",
        "body-mismatch",
      ]) {
        await check("ambiguous acknowledgement holds " + field, async () => {
          const result = await send(field);
          assert.equal(result.status, "uncertain");
          assert.equal(result.ok, false);
          assert.equal((await row(field)).anbieter_id, null);
          await q("UPDATE lukas_sms SET created_at=now()-interval '1 hour' WHERE text=$1", [field]);
          const held = await send(field, "lukas");
          assert.equal(held.status, "uncertain");
          assert.equal(calls.filter((x) => x === field).length, 1);
        });
      }
      await check(
        "invalid operator input is rejected before the gateway and never logged as a send",
        async () => {
          const initialWrites = calls.length;
          const invalid = await post("/lukas/sms", { an: [number], text: "recipient was an array" });
          assert.equal(invalid.status, 400);
          const invalidText = await post("/lukas/sms", {
            an: number,
            text: { value: "never send the object" },
          });
          assert.equal(invalidText.status, 400);
          assert.equal(calls.length, initialWrites);
        },
      );
      assert.deepEqual(badRequests, []);
    } finally {
      globalThis.fetch = http;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "SMS receipt regressions");
}
