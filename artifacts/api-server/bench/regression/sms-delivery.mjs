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
    const { default: actions } = await import("../../src/routes/emergency-stop.ts");
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }), hook, lukasAuth, phone, inbox, actions);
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
    const prices = new Map();
    const row = async (text) => (await q("SELECT * FROM lukas_sms WHERE text=$1", [text])).rows[0];
    const alerts = async () => (await q("SELECT * FROM lukas_meldungen ORDER BY id")).rows;
    const now = Math.floor(Date.now() / 1000);
    let duringPost = async () => {};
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
          if (body.startsWith("early-")) {
            await duringPost({ message_id, custom_string, to });
            if (body === "early-timeout") throw new DOMException("uncertain", "TimeoutError");
          }
          if (body === "review-now" || body.startsWith("review-timeout-")) throw new DOMException("uncertain", "TimeoutError");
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
            data: { messages: [{ to, status: "SUCCESS", message_id, message_price: prices.get(body) }] },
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
          assert.equal(await review(held.rows[0].id), false);
          assert.equal(await review(held.rows[0].id, current.id), true);
          assert.equal(await review(held.rows[0].id, current.id), false);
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
          assert.equal(await review(held.rows[0].id, (await row("review-now")).id), true);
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
      await check("an early callback is checked once after acceptance without another send", async () => {
        const before = reads.length;
        const writes = calls.length;
        let callbackStatus;
        duringPost = async (hint) => {
          assert.equal((await row("early-accepted")).status, "offen");
          setReceipt("early-accepted", 301, { status_text: "Failed" });
          callbackStatus = (await webhook({ ...hint, status_code: 201 }, token, true)).status;
          assert.equal(reads.length, before, "no provider GET before local acceptance");
        };
        const value = await send("early-accepted", "lukas");
        assert.ok(value.ok);
        assert.equal(calls.length, writes + 1);
        assert.ok([204, 503].includes(callbackStatus));
        const failed = await row("early-accepted");
        assert.equal(reads.length, before + 1, "an early report was lost");
        assert.equal(failed.delivery_state, "failed");
        assert.equal(failed.status, "SUCCESS");
        assert.ok(failed.delivery_notice_id);
        assert.equal((await send("early-accepted", "dashboard")).wiederholung, true);
        assert.equal(calls.length, writes + 1);
      });
      await check("an early hint cannot confirm a timed out send or release the hold", async () => {
        const before = reads.length;
        const writes = calls.length;
        duringPost = async (hint) => {
          setReceipt("early-timeout", 201);
          await webhook(hint);
        };
        assert.equal((await send("early-timeout")).status, "uncertain");
        assert.equal((await row("early-timeout")).delivery_state, null);
        assert.equal((await send("early-timeout", "lukas")).status, "uncertain");
        assert.equal(reads.length, before);
        assert.equal(calls.length, writes + 1);
      });
      await check("an early hint must match the eventual provider reference and correlation", async () => {
        const before = reads.length;
        const outcomes = [];
        for (const [body, key, incorrect] of [
          ["early-other", "message_id", "demo-ref-999999"],
          ["early-source", "custom_string", "other-1"],
          ["early-recipient", "to", "+49123456782"],
          ["early-mistyped", "custom_string", ["dashboard-1"]],
        ]) {
          duringPost = async (hint) => {
            setReceipt(body, 201);
            outcomes.push((await webhook({ ...hint, [key]: incorrect })).status);
          };
          const value = await send(body);
          assert.equal(value.ok, true);
          assert.equal((await row(body)).delivery_state, null);
        }
        assert.equal(reads.length, before);
        assert.equal(outcomes.length, 4);
      });
      await check("receipt lookup failure after an early hint never changes a successful send", async () => {
        const before = reads.length;
        const writes = calls.length;
        duringPost = async (hint) => {
          response = () => Promise.reject(new Error("synthetic delivery service outage"));
          await webhook(hint);
        };
        assert.equal((await send("early-outage")).ok, true);
        const sent = await row("early-outage");
        assert.equal(sent.status, "SUCCESS");
        assert.equal(sent.delivery_state, null);
        assert.equal(sent.delivery_signal, null, "stale wake-up after lookup outage");
        assert.equal(reads.length, before + 1);
        setReceipt("early-outage", 201);
        assert.equal((await checkManual(sent.id)).status, 200);
        assert.equal((await row("early-outage")).delivery_state, "delivered");
        assert.equal(calls.length, writes + 1);
      });
      await check("a terminal report arriving during a pending read gets a fresh lookup", async () => {
        await send("late-event");
        const sms = await row("late-event");
        const before = reads.length;
        const writes = calls.length;
        const hold = Promise.withResolvers();
        const started = Promise.withResolvers();
        response = async () => {
          started.resolve();
          await hold.promise;
          return envelope(receipt("late-event", 200, { timestamp: now - 1 }));
        };
        const first = checkManual(sms.id);
        await Promise.race([
          started.promise,
          first.then(() => {
            throw Error("GET did not start");
          }),
        ]);
        setReceipt("late-event", 301, { status_text: "Failed" });
        const notifications = Promise.all(
          Array.from({ length: 10 }, () => webhook({ message_id: sms.anbieter_id })),
        );
        await new Promise((resolve) => setTimeout(resolve, 110));
        hold.resolve();
        assert.equal((await first).status, 200);
        assert.ok((await notifications).every((result) => result.status === 204));
        assert.equal((await row("late-event")).delivery_state, "failed", "later report lost");
        assert.equal(reads.length, before + 2, "one original read and one trailing request for the burst");
        assert.equal(calls.length, writes);
      });
      for (const [name, first, last] of [
        ["escalate", 301, 201],
        ["expired-escalate", 301, 301],
      ]) {
        await check(
          "a new adverse status after acknowledgement raises one fresh alert for " + name,
          async () => {
            await send(name);
            const sms = await row(name);
            const initial = (await alerts()).length;
            setReceipt(name, first, { error_text: last === 201 ? "Hard failure" : "Receipt expired" });
            await checkManual(sms.id);
            const original = (await row(name)).delivery_notice_id;
            assert.equal((await post("/lukas/meldungen/" + original + "/read")).status, 200);
            setReceipt(name, last, { timestamp: now + 1 });
            await checkManual(sms.id);
            await checkManual(sms.id);
            const saved = await row(name);
            assert.equal(saved.delivery_state, last === 201 ? "conflict" : "failed");
            const history = (await alerts()).slice(initial);
            assert.equal(
              history.filter((item) => item.status === "offen").length,
              1,
              "new issue hidden by prior acknowledgement",
            );
            assert.equal(history.find((item) => item.status === "offen").id, saved.delivery_notice_id);
            assert.equal((await post("/lukas/meldungen/" + saved.delivery_notice_id + "/read")).status, 200);
            setReceipt(name, last, { timestamp: now + 2 });
            await checkManual(sms.id);
            assert.equal((await alerts()).slice(initial).filter((item) => item.status === "offen").length, 0);
          },
        );
      }
      await check(
        "an ID-only notification is private, bounded and held until the provider confirms",
        async () => {
          const before = reads.length;
          const writes = calls.length;
          const statuses = [];
          duringPost = async (hint) => {
            const pending = await row("early-id-only");
            setReceipt("early-id-only", 201);
            const signals = await Promise.all(
              Array.from({ length: 5 }, () => webhook({ message_id: hint.message_id, status_code: 301 })),
            );
            statuses.push(...signals.map((item) => item.status));
            assert.equal(reads.length, before);
            const held = await row("early-id-only");
            assert.match(held.delivery_signal, /^[0-9a-f]{64}$/);
            assert.equal(held.id, pending.id);
            assert.equal(held.anbieter_id, null);
            const body = await (await get()).json();
            assert.ok(!JSON.stringify(body).includes(held.delivery_signal));
            assert.ok(!JSON.stringify(body).includes("deliverySignal"));
          };
          assert.ok((await send("early-id-only")).ok);
          assert.deepEqual(statuses, Array(5).fill(503));
          const sent = await row("early-id-only");
          assert.equal(sent.delivery_signal, null);
          assert.equal(sent.delivery_state, "delivered");
          assert.equal(reads.length, before + 1);
          assert.equal(calls.length, writes + 1);
        },
      );
      await check("ambiguous pending submissions wait for an unambiguous callback", async () => {
        const both = Promise.withResolvers();
        const before = reads.length;
        let inside = 0;
        let inspected = 0;
        const results = [];
        duringPost = async (hint) => {
          if (++inside === 2) both.resolve();
          await both.promise;
          results.push((await webhook({ message_id: hint.message_id })).status);
          assert.equal((await row("early-simultaneous-a")).delivery_signal, null);
          assert.equal((await row("early-simultaneous-b")).delivery_signal, null);
          const { rows } = await q(
            "SELECT count(*)::int AS n FROM lukas_sms WHERE status='offen' AND text LIKE 'early-simultaneous-%'",
          );
          assert.equal(rows[0].n, 2);
          if (++inspected === 2) resume.resolve();
          await resume.promise;
        };
        const resume = Promise.withResolvers();
        const sent = await Promise.all([send("early-simultaneous-a"), send("early-simultaneous-b", "lukas")]);
        assert.ok(sent.every((result) => result.ok));
        assert.deepEqual(results, [503, 503]);
        assert.equal(reads.length, before);
        setReceipt("early-simultaneous-b", 201);
        const b = await row("early-simultaneous-b");
        assert.equal((await webhook({ message_id: b.anbieter_id })).status, 204);
        assert.equal((await row("early-simultaneous-b")).delivery_state, "delivered");
        assert.equal((await row("early-simultaneous-a")).delivery_state, null);
        assert.equal(reads.length, before + 1);
      });
      await check("a lost acknowledgement write holds the action even if the gateway accepted", async () => {
        const writes = calls.length;
        await q(`CREATE FUNCTION skip_sms_update() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.status='SUCCESS' THEN RETURN NULL; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER skip_ack BEFORE UPDATE ON lukas_sms FOR EACH ROW EXECUTE FUNCTION skip_sms_update()`);
        let sent;
        try {
          sent = await send("lost-write");
        } finally {
          await q("DROP TRIGGER skip_ack ON lukas_sms; DROP FUNCTION skip_sms_update()");
        }
        const unsaved = await row("lost-write");
        await q("UPDATE lukas_sms SET created_at=now()-interval '1 hour' WHERE id=$1", [unsaved.id]);
        const repeated = await send("lost-write", "lukas");
        assert.equal(calls.length, writes + 1, "a missing write allowed a new submission");
        assert.equal(sent.status, "uncertain");
        assert.equal(repeated.status, "uncertain");
        assert.equal(unsaved.status, "uncertain");
        assert.ok(unsaved.delivery_notice_id);
      });
      const pendingActions = async () => {
        const res = await http(url + "/lukas/aktionen?status=unklar", {
          headers: { Authorization: "Bearer " + operator },
        });
        assert.equal(res.status, 200);
        return res.json();
      };
      const resolve = (id, body, auth) => post("/lukas/aktionen/" + id + "/review-sms", body, auth);
      const regularReview = (id) => post("/lukas/aktionen/" + id + "/geklaert");
      const old = async (tool = "send_sms") => (await q(
        "INSERT INTO lukas_aktionen (werkzeug,fingerabdruck,status,ergebnis) VALUES ($1,md5(random()::text),'unklar','lost') RETURNING id",
        [tool],
      )).rows[0].id;

      await check("SMS review identifies both concurrent sends without guessing from recipient or time", async () => {
        const before = calls.length;
        await Promise.all([send("review-timeout-a"), send("review-timeout-b", "lukas")]);
        const [a,b] = await Promise.all([row("review-timeout-a"),row("review-timeout-b")]);
        const actions = await pendingActions();
        assert.equal(calls.length, before + 2);
        for (const sms of [a,b]) {
          const record = actions.find((candidate) => candidate.smsId === sms.id);
          assert.ok(record);
          assert.equal(record.id, sms.action_id);
          assert.equal(record.werkzeug, "send_sms");
          assert.equal(record.status, "unklar");
          assert.equal(record.ergebnis.includes(number), false, "omit the phone number from the review list");
        }
        assert.notEqual(a.action_id,b.action_id);
        await assert.rejects(q("UPDATE lukas_sms SET action_id=$1 WHERE id=$2", [a.action_id,b.id]),{code:"23505"});
        await assert.rejects(q("UPDATE lukas_sms SET action_id=-1 WHERE id=$1", [a.id]),{code:"23503"});
        for (const body of [{},{reviewedSmsId:null},{reviewedSmsId:b.id},{reviewedSmsId:String(a.id)},
               {reviewedSmsId:a.id,send:true},{reviewedSmsId:[a.id]}]) {
          assert.ok([400,409].includes((await resolve(a.action_id,body)).status));
        }
        const body = {reviewedSmsId:a.id};
        assert.equal((await regularReview(a.action_id)).status,409);
        assert.equal((await post("/lukas/aktionen/" + a.action_id + "/geklaert",body)).status,409);
        assert.equal((await resolve(a.action_id,body,"")).status,401);
        assert.equal((await pendingActions()).filter((r)=>[a.action_id,b.action_id].includes(r.id)).length,2);
        const outcomes = await Promise.all(Array.from({length:5},async()=> (await resolve(a.action_id,body)).status));
        assert.deepEqual(outcomes.sort(),[200,404,404,404,404]);
        const after = await pendingActions();
        assert.equal(after.some((r)=>r.id===a.action_id),false);
        assert.equal(after.find((r)=>r.id===b.action_id)?.smsId,b.id);
        assert.equal((await row("review-timeout-a")).status,"uncertain");
        assert.equal(calls.length,before+2);
        const list=(await (await get()).json()).nachrichten;
        assert.ok(list.every((r)=>!("actionId" in r) && !("deliverySignal" in r)));
      });

      await check("the review endpoint rejects action aliases before any state change", async () => {
        const id = await old("ruf_an");
        const odd = [id+".0",id+"e0","0"+id,"0x"+id.toString(16),"+"+id,"%20"+id,"2147483648"];
        const results=[];
        for (const alias of odd) {
          results.push((await regularReview(alias)).status);
          assert.equal((await resolve(alias,{reviewedSmsId:null})).status,400);
        }
        assert.deepEqual(results, Array(odd.length).fill(400));
        assert.equal((await resolve(id,{reviewedSmsId:null})).status,409);
        assert.equal((await regularReview(id)).status,200);
      });

      await check("older unlinked SMS holds require explicit manual review and stay unlinked", async () => {
        const id=await old();
        const item=(await pendingActions()).find((r)=>r.id===id);
        assert.equal(item.smsId,null);
        assert.equal((await resolve(id,{})).status,400);
        assert.equal((await regularReview(id)).status,409);
        assert.equal((await resolve(id,{reviewedSmsId:1})).status,409);
        assert.equal((await resolve(id,{reviewedSmsId:null})).status,200);
      });

      await check("an unrecorded review does not report success",async()=>{
        const id=await old();
        await q(`CREATE FUNCTION no_review() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN NEW.status='unklar'; RETURN NEW; END; $$;
          CREATE TRIGGER no_review BEFORE UPDATE ON lukas_aktionen FOR EACH ROW EXECUTE FUNCTION no_review()`);
        try {
          assert.notEqual((await resolve(id,{reviewedSmsId:null})).status,200);
          assert.ok((await pendingActions()).some((r)=>r.id===id));
        } finally {
          await q("DROP TRIGGER no_review ON lukas_aktionen; DROP FUNCTION no_review()");
        }
      });

      await check("an unbound SMS reservation cannot reach the gateway",async()=>{
        await q(`CREATE FUNCTION remove_link() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN NEW=jsonb_populate_record(NEW,'{"action_id":null}'); RETURN NEW; END; $$;
          CREATE TRIGGER remove_link BEFORE INSERT ON lukas_sms FOR EACH ROW EXECUTE FUNCTION remove_link()`);
        try {
          const before=calls.length;
          const result=await post("/lukas/sms",{an:number,text:"missing-binding"});
          assert.equal(calls.length,before);
          assert.notEqual(result.status,200);
          assert.equal(await row("missing-binding"),undefined);
        } finally {
          await q("DROP TRIGGER remove_link ON lukas_sms; DROP FUNCTION remove_link()");
        }
      });
      // A network timeout reported by the provider is different from a
      // request timeout while trying to send or retrieve the receipt.
      for (const [label, status_text, error_text, expected] of [
        ["reason unspecified", "Failed", "Unknown failure", "failed"],
        ["unknown destination", "Failed", "Unknown subscriber", "failed"],
        ["inactive destination", "Failed", "Unknown subscriber; inactive number", "failed"],
        ["carrier timeout", "Failed", "Network timeout when delivering message", "failed"],
        ["network rejection", "Failed", "Rejected by the recipient network", "failed"],
        ["cancelled", "Cancelled", "Message is cancelled", "failed"],
        ["report timeout", "Failed", "Delivery report timed out", "unconfirmed"],
        ["report expired", "Failed", "Message delivery receipt expired", "unconfirmed"],
        ["report absent", "Failed", "No delivery report received", "unconfirmed"],
        ["receipt absent", "Failed", "Missing delivery receipt", "unconfirmed"],
        ["receipt unavailable", "Failed", "Delivery receipt not found", "unconfirmed"],
        ["unknown outcome", "Unknown", "", "unconfirmed"],
        ["success label", "Success", "", null],
        ["sent label", "Sent", "Unknown failure", null],
        ["handset label", "Failed", "Message delivered to handset", null],
        ["delivery label", "Failed", "Delivered", null],
        ["contradictory status", "Delivered.", "Delivery receipt expired", null],
      ]) {
        await check("301 interpretation for " + label, async () => {
          const text = "carrier " + label;
          const before = calls.length;
          await send(text);
          const sent = await row(text);
          setReceipt(text, "301", { status_text, error_text });
          const confirmed = await checkManual(sent.id);
          assert.equal(confirmed.status, expected === null ? 503 : 200);
          const current = await row(text);
          assert.equal(current.delivery_state, expected);
          assert.equal(current.status, "SUCCESS");
          assert.equal(Boolean(current.delivery_notice_id), expected !== null);
          assert.equal(calls.length, before + 1);
        });
      }
      for (const [age, ahead, duplicate] of [
        [290, 30, true],
        [310, -30, false],
      ]) {
        await check("five minutes by database time with worker skew " + ahead, async () => {
          const text = "clock skew " + ahead;
          const before = calls.length;
          assert.ok((await send(text)).ok);
          await q("UPDATE lukas_sms SET created_at=statement_timestamp()-make_interval(secs=>$2) WHERE text=$1", [text, age]);
          const restore = Date.now;
          try {
            Date.now = () => restore() + ahead * 1000;
            const result = await send(text, "lukas");
            assert.equal(calls.length, before + (duplicate ? 1 : 2));
            assert.equal(Boolean(result.wiederholung), duplicate);
          } finally {
            Date.now = restore;
          }
        });
      }
      // A matched SQL statement can still fail to retain its intended values.
      // Keep the notification and the provider evidence in one commit.
      for (const [label, target, impact] of [
        ["suppressed delivery", "UPDATE OF delivery_state ON lukas_sms", "RETURN NULL;"],
        ["substituted status", "UPDATE OF delivery_state ON lukas_sms", "NEW.delivery_state='delivered';"],
        ["wrong code", "UPDATE OF delivery_state ON lukas_sms", "NEW.delivery_code=201;"],
        ["wrong timestamp", "UPDATE OF delivery_state ON lukas_sms", "NEW.delivery_at=now()-interval '2 days';"],
        ["lost timestamp", "UPDATE OF delivery_state ON lukas_sms", "NEW.delivery_checked_at=NULL;"],
        ["suppressed link", "UPDATE OF delivery_notice_id ON lukas_sms", "RETURN NULL;"],
        ["incorrect link", "UPDATE OF delivery_notice_id ON lukas_sms", "NEW.delivery_notice_id=NULL;"],
        ["changed row while linking", "UPDATE OF delivery_notice_id ON lukas_sms", "NEW.status='failed';"],
        ["suppressed alert", "INSERT ON lukas_meldungen", "RETURN NULL;"],
        ["lost urgency", "INSERT ON lukas_meldungen", "NEW.dringend=false;"],
        ["wrong subject", "INSERT ON lukas_meldungen", "NEW.betreff='unrelated';"],
        ["wrong content", "INSERT ON lukas_meldungen", "NEW.text='unrelated';"],
        ["closed on insert", "INSERT ON lukas_meldungen", "NEW.status='erledigt';"],
        ["already mailed", "INSERT ON lukas_meldungen", "NEW.alarmiert_at=now();"],
        ["notice with reply", "INSERT ON lukas_meldungen", "NEW.antwort='unrelated';"],
      ]) {
        await check("hold an incomplete delivery transaction for " + label, async () => {
          const text = "storage " + label;
          const writes = calls.length;
          await send(text);
          const sent = await row(text);
          setReceipt(text, 301, { status_text: "Failed" });
          const before = (await alerts()).length;
          const table = target.split(" ").at(-1);
          await q("CREATE FUNCTION change_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
            impact + " RETURN NEW; END; $$; CREATE TRIGGER change_receipt BEFORE " + target +
            " FOR EACH ROW EXECUTE FUNCTION change_receipt()");
          try {
            const result = await webhook({ message_id: sent.anbieter_id });
            assert.equal(result.status, 503);
            assert.equal((await row(text)).delivery_state, null);
            assert.equal((await row(text)).delivery_notice_id, null);
            assert.equal((await alerts()).length, before);
          } finally {
            await q("DROP TRIGGER change_receipt ON " + table + "; DROP FUNCTION change_receipt()");
          }
          assert.equal((await checkManual(sent.id)).status, 200);
          assert.equal((await row(text)).delivery_state, "failed");
          assert.equal((await alerts()).length, before + 1);
          assert.equal((await row(text)).delivery_notice_id, (await alerts()).at(-1).id);
          assert.equal((await webhook({ message_id: sent.anbieter_id })).status, 204);
          assert.equal((await alerts()).length, before + 1);
          assert.equal(calls.length, writes + 1);
        });
      }
      await check("an unrecorded positive carrier result cannot appear as recorded", async () => {
        await send("verify-delivered");
        const saved = await row("verify-delivered");
        setReceipt("verify-delivered", 201);
        await q("CREATE FUNCTION omit_success() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$; " +
          "CREATE TRIGGER omit_success BEFORE UPDATE OF delivery_state ON lukas_sms FOR EACH ROW EXECUTE FUNCTION omit_success()");
        try {
          const result = await checkManual(saved.id);
          assert.equal(result.status, 503);
          assert.deepEqual(await result.json(), { result: "unavailable" });
          assert.equal((await row("verify-delivered")).delivery_state, null);
        } finally {
          await q("DROP TRIGGER omit_success ON lukas_sms; DROP FUNCTION omit_success()");
        }
        assert.equal((await checkManual(saved.id)).status, 200);
        assert.equal((await row("verify-delivered")).delivery_state, "delivered");
      });
      await check("an unconfirmed read cannot close the alert or inject a reply", async () => {
        const saved = await row("refused");
        const endpoint = "/lukas/meldungen/" + saved.delivery_notice_id + "/read";
        const writes = calls.length;
        await q("CREATE FUNCTION false_read() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
          "NEW.gelesen=false; NEW.antwort='unrelated'; RETURN NEW; END; $$; " +
          "CREATE TRIGGER false_read BEFORE UPDATE ON lukas_meldungen FOR EACH ROW EXECUTE FUNCTION false_read()");
        try {
          const res = await post(endpoint);
          assert.notEqual(res.status, 200);
          const current = (await alerts()).find(item => item.id === saved.delivery_notice_id);
          assert.equal(current.status, "offen");
          assert.equal(current.antwort, null);
        } finally {
          await q("DROP TRIGGER false_read ON lukas_meldungen; DROP FUNCTION false_read()");
        }
        assert.equal((await post(endpoint)).status, 200);
        assert.equal(calls.length, writes);
      });
      for (const [label, alias] of [
        ["float", id => id + ".0"],
        ["exponent", id => id + "e0"],
        ["hex", id => "0x" + id.toString(16)],
        ["zero padding", id => "0" + id],
      ]) {
        await check("reading an SMS alert rejects " + label + " identifiers", async () => {
          const text = "alias " + label;
          await send(text);
          setReceipt(text, 301);
          await checkManual((await row(text)).id);
          const notificationId = (await row(text)).delivery_notice_id;
          assert.equal((await post("/lukas/meldungen/" + alias(notificationId) + "/read")).status, 400);
          assert.equal((await alerts()).find(alert => alert.id === notificationId).status, "offen");
          assert.equal((await post("/lukas/meldungen/" + notificationId + "/read")).status, 200);
        });
      }
      for (const [label, value, expected] of [
        ["decimal", "0.03600", "0.03600"],
        ["number", 0.045, "0.045"],
        ["zero", 0, "0"],
        ["missing", undefined, null],
        ["negative", -1, null],
        ["invalid", "not a price", null],
      ]) {
        await check("keep an optional price separate from delivery: " + label, async () => {
          const text = "price " + label;
          prices.set(text, value);
          const result = await send(text);
          assert.equal(result.ok, true);
          assert.equal(result.preis ?? null, expected);
          const saved = await row(text);
          assert.equal(saved.preis, expected);
          assert.equal(saved.delivery_state, null);
          assert.equal((await send(text, "lukas")).wiederholung, true);
          assert.equal(calls.filter((c) => c === text).length, 1);
        });
      }
      // Keep every case visible within the overview's open-notice limit.
      await q("UPDATE lukas_meldungen SET status='erledigt', gelesen=true, erledigt_at=now() WHERE status='offen'");
      const inspect = async (path) =>
        (await http(url + "/lukas/" + path, { headers: { Authorization: "Bearer " + operator } })).json();
      const observed = async (id) => {
        const [item] = (await inspect("sms?id=" + id)).nachrichten;
        const inbox = (await inspect("meldungen")).find((m) => m.smsId === id);
        const dashboard = (await inspect("wartet")).meldungen.find((m) => m.smsId === id);
        return [item.deliveryState, inbox?.smsStatus, dashboard?.smsStatus];
      };
      for (const [label, change] of [
        ["complete", null],
        ["missing delivery time", "delivery_at=NULL"],
        ["missing check time", "delivery_checked_at=NULL"],
        ["missing provider ID", "anbieter_id=NULL"],
        ["invalid provider ID", "anbieter_id='not an id'"],
        ["mismatched carrier code", "delivery_code=301"],
        ["delivery before submission", "delivery_at=created_at-interval '12 minutes'"],
        ["delivery after check", "delivery_at=delivery_checked_at+interval '12 minutes'"],
        ["future verification", "delivery_checked_at=now()+interval '1 day'"],
        ["future report and verification", "delivery_checked_at=now()+interval '1 day',delivery_at=now()+interval '1 day'"],
        ["missing report state", "delivery_state=NULL"],
        ["contradictory failure", "delivery_state='failed'"],
        ["duplicate reference", "duplicate"],
      ]) {
        await check("an SMS alert and its detail agree with stored evidence: " + label, async () => {
          const text = "receipt evidence " + label;
          await send(text);
          const { id } = await row(text);
          setReceipt(text, 301, { status_text: "Delivery report expired", timestamp: now - 1 });
          assert.equal((await checkManual(id)).status, 200);
          setReceipt(text, 201);
          assert.equal((await checkManual(id)).status, 200);
          if (change === "duplicate") {
            await q(`INSERT INTO lukas_sms (nummer, text, richtung, status, anbieter_id)
              SELECT nummer, 'another record', richtung, status, anbieter_id FROM lukas_sms WHERE id=$1`, [id]);
          } else if (change) {
            await q("UPDATE lukas_sms SET " + change + " WHERE id=$1", [id]);
          }
          const before = [calls.length, reads.length];
          const expected = change ? "unconfirmed" : "delivered";
          const states = await observed(id);
          const alert = (await row(text)).delivery_notice_id;
          assert.equal((await post("/lukas/meldungen/" + alert + "/read")).status, 200);
          assert.deepEqual(states, [expected, expected, expected]);
          assert.deepEqual([calls.length, reads.length], before);
          if (label === "duplicate reference") {
            assert.equal((await checkManual(id)).status, 409);
            assert.deepEqual([calls.length, reads.length], before);
          }
          if (label === "missing check time" || label === "missing delivery time") {
            assert.equal((await checkManual(id)).status, 200);
            const saved = await row(text);
            assert.equal(saved.delivery_state, "delivered");
            assert.ok(saved.delivery_at && saved.delivery_checked_at);
            assert.equal(calls.length, before[0]);
            assert.equal(reads.length, before[1] + 1);
          }
        });
      }
      // Older senders wrote the same catch-all status after a connection loss
      // and an actual rejection. Only an unambiguous refusal is definitive.
      for (const [label, status, reference, extra, expected] of [
        ["legacy connection error", "fehlgeschlagen", null, "", "uncertain"],
        ["unknown gateway response", "HTTP 503", null, "", "uncertain"],
        ["provider throttled", "THROTTLED", null, "", "uncertain"],
        ["refusal with provider ID", "INVALID_RECIPIENT", "old-id", "", "uncertain"],
        ["refusal with carrier code", "INVALID_RECIPIENT", null, "delivery_code=201", "uncertain"],
        ["refusal with verification time", "INVALID_RECIPIENT", null, "delivery_checked_at=now()", "uncertain"],
        ["explicit refusal", "INVALID_RECIPIENT", null, "", "rejected"],
        ["explicit HTTP refusal", "UNAUTHORIZED", null, "", "rejected"],
      ]) {
        await check("consistent submission evidence after a restore: " + label, async () => {
          const text = "legacy " + label;
          await send(text);
          const { id } = await row(text);
          setReceipt(text, 301);
          assert.equal((await checkManual(id)).status, 200);
          await q(`UPDATE lukas_sms SET status=$2, anbieter_id=$3, delivery_state=NULL, delivery_at=NULL,
              delivery_code=NULL, delivery_checked_at=NULL WHERE id=$1`, [id, status, reference]);
          if (extra) await q("UPDATE lukas_sms SET " + extra + " WHERE id=$1", [id]);
          const before = [calls.length, reads.length];
          const states = await observed(id);
          const alert = (await row(text)).delivery_notice_id;
          assert.equal((await post("/lukas/meldungen/" + alert + "/read")).status, 200);
          assert.deepEqual(states, [null, expected, expected]);
          assert.equal((await checkManual(id)).status, 409);
          assert.deepEqual([calls.length, reads.length], before);
        });
      }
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
