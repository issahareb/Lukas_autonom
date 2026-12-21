// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const worker = ["--import", "tsx", fileURLToPath(import.meta.url)];
    const report = runInFixture(url, [...worker, "worker"]) + runInFixture(url, [...worker, "restart"]);
    for (const value of [
      "49123456782",
      "49123456789",
      "first reply",
      "original only",
      "inbound-private",
      "notice-test@example.invalid",
    ]) {
      assert(!report.includes(value), "Private SMS metadata reached the log");
    }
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
    Object.assign(process.env, {
      LUKAS_API_TOKEN: "operator-for-incoming-fixture",
      LUKAS_CLICKSEND_WEBHOOK_TOKEN: "local-inbound-form-only-not-an-account-key",
      LUKAS_DAILY_REPORT_LANGUAGE: "en",
    });
    const { default: phone, telefonWebhookRouter: hook } = await import("../../src/routes/phone.ts");
    const { default: express } = await import("express");
    const { once } = await import("node:events");
    const { default: inbox } = await import("../../src/routes/lukas.ts");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const token = process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN;
    const operator = process.env.LUKAS_API_TOKEN;
    const path = "/sms/eingehend";
    const actions = (await q("SELECT count(*)::int AS count FROM lukas_aktionen")).rows[0].count;
    let attempts = 0;
    const loopback = globalThis.fetch;
    globalThis.fetch = async () => {
      attempts++;
      throw Error("No outbound traffic allowed");
    };
    const handler = hook.stack.find((r) => r.route?.path === path).route.stack[0].handle;
    // Some releases acknowledge before the storage operation. Observe its
    // completion as well as the actual HTTP response without any fixed delay.
    const writes = [];
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }));
    app.post(path, (req, res, next) => {
      const settled = Promise.resolve(handler(req, res, next));
      writes.push(settled);
      return settled;
    });
    app.use(lukasAuth, phone, inbox);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    const send = async (payload, asForm = false, query = "?token=" + token, expected = 200) => {
      const res = await loopback(base + path + query, {
        method: "POST",
        headers: { "content-type": asForm ? "application/x-www-form-urlencoded" : "application/json" },
        body: asForm ? new URLSearchParams(payload) : JSON.stringify(payload),
      });
      const reply = await res.text();
      assert.equal(res.status, expected);
      assert(!reply.includes(payload.body));
      await Promise.all(writes.splice(0));
    };
    const make = (key, body = "first reply", from = "+49123456782") => ({
      to: "+493023125041",
      from,
      body,
      message_id: key,
      original_message_id: "same-parent",
      timestamp: 1700101010,
    });
    const state = async () => ({
      messages: (await q("SELECT * FROM lukas_sms WHERE richtung='rein' ORDER BY id")).rows,
      notices: (await q("SELECT * FROM lukas_meldungen ORDER BY id")).rows,
    });
    const post = (url, body = {}) =>
      loopback(base + "/lukas/" + url, {
        method: "POST",
        headers: { Authorization: "Bearer " + operator, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const get = async (url) =>
      (await loopback(base + "/lukas/" + url, { headers: { Authorization: "Bearer " + operator } })).json();
    const privateBody = "An incoming reply with a task request. No action may start.";
    try {
      if (process.argv[2] === "restart") {
        const before = await state();
        const id = before.messages.find((r) => r.text === privateBody).delivery_notice_id;
        assert(before.notices.find((n) => n.id === id).gelesen);
        await send(make("inbound-private", privateBody, "+49123456789"), true);
        assert.deepEqual(await state(), before);
        assert.equal(attempts, 0);
        console.log("PASS a new server process cannot reopen a read reply on replay");
      } else {
        await check("incoming callbacks require the configured token", async () => {
          const msg = make("inbound-a");
          await send(msg, true, "", 401);
          await send(msg, true, "?token=wrong", 401);
          await send(msg, true, "?token[]=" + token, 401);
          await send(msg, true, "?token=" + token + "&token=" + token, 401);
          assert.equal((await state()).messages.length, 0);
        });
        await check("an exact replay does not add a second SMS or notice", async () => {
          const msg = make("inbound-a");
          await send(msg);
          await send(msg, true);
          const { messages, notices } = await state();
          assert.equal(messages.length, 1, "stored copies");
          assert.equal(notices.length, 1, "notifications");
        });
        await check("different replies to one original message each get a notice", async () => {
          await send(make("inbound-b", "second reply"), true);
          const { messages, notices } = await state();
          assert.equal(messages.filter((x) => x.text === "second reply").length, 1);
          assert.equal(notices.length, 2, "notifications for same sender");
        });
        await check("distinct inbound IDs with identical text remain separate", async () => {
          await send(make("inbound-c", "second reply"));
          const { messages, notices } = await state();
          assert.equal(messages.filter((x) => x.text === "second reply").length, 2);
          assert.equal(notices.length, 3, "notifications for same text");
        });
        await check("concurrent duplicate callbacks do not race", async () => {
          const before = await state();
          await Promise.all(
            Array.from({ length: 8 }, (_, i) =>
              send(make("inbound-race", "overlap", "+49123456783"), Boolean(i % 2)),
            ),
          );
          await Promise.all(writes);
          const { messages, notices } = await state();
          assert.equal(messages.length - before.messages.length, 1);
          assert.equal(notices.length - before.notices.length, 1);
        });
        await check("four replies in twelve callbacks create four entries and four notices", async () => {
          const { messages, notices } = await state();
          assert.deepEqual([messages.length, notices.length], [4, 4]);
          assert.deepEqual(
            messages.map((m) => m.delivery_notice_id),
            notices.map((m) => m.id),
          );
        });
        await check(
          "an inbound SMS is readable but never an action, approval or delivery report",
          async () => {
            const body = privateBody;
            const payload = make("inbound-private", body, "+49123456789");
            await send(payload, true);
            const row = (await state()).messages.find((r) => r.text === body);
            const id = row.delivery_notice_id;
            assert.ok(id);
            assert.equal(row.anbieter_id, null);
            assert.equal(row.action_id, null);
            assert.equal(row.delivery_state, null);
            assert.ok(!JSON.stringify(row).includes("inbound-private"));
            const notice = (await state()).notices.find((n) => n.id === id);
            assert.equal(notice.dringend, false);
            assert(!notice.text.includes(body));
            assert(!notice.betreff.includes(payload.from));
            const items = await get("meldungen");
            const entry = items.find((n) => n.id === id);
            assert.equal(entry.smsStatus, "incoming");
            assert.equal(entry.smsId, row.id);
            assert.ok(entry.text.includes(body) && entry.text.includes(payload.from));
            const open = (await get("wartet")).meldungen.find((n) => n.id === id);
            assert.equal(open.smsId, row.id);
            assert.equal((await post("sms/" + row.id + "/delivery")).status, 409);
            assert.equal((await post("meldungen/" + id + "/antwort", { antwort: "Test" })).status, 409);
            const acks = await Promise.all([
              post("meldungen/" + id + "/read"),
              post("meldungen/" + id + "/read"),
            ]);
            assert.deepEqual(acks.map((a) => a.status).sort(), [200, 409]);
            await send(payload);
            const saved = await state();
            assert.equal(saved.messages.filter((r) => r.text === body).length, 1);
            assert.equal(saved.notices.find((n) => n.id === id).gelesen, true);
            assert.equal(saved.notices.find((n) => n.id === id).antwort, null);
          },
        );
        await check("invalid or absent sender and text cannot create a receipt", async () => {
          const start = await state();
          await send({ ...make("no-number"), from: "" });
          await send({ ...make("no-body"), body: "   " });
          assert.deepEqual(await state(), start);
        });
        await check("a changed sender or message cannot be hidden behind a repeated ID", async () => {
          const before = await state();
          const msg = make("inbound-edited", "update 1");
          await send(msg);
          await send({ ...msg, body: "update 2" });
          await send({ ...msg, from: "+49123456781" });
          await send({ ...msg, to: "+493023125042" });
          const after = await state();
          assert.equal(after.messages.length - before.messages.length, 4);
          assert.equal(after.notices.length - before.notices.length, 4);
        });
        await check("the comparison includes the part beyond the 2000-character display limit", async () => {
          const before = await state();
          const prefix = "A".repeat(2000);
          const msg = make("incoming-limit", prefix + "1");
          await send(msg);
          await send({ ...msg, body: prefix + "2" });
          await send(msg, true);
          const after = await state();
          assert.deepEqual(
            after.messages.slice(before.messages.length).map((m) => m.text),
            [prefix, prefix],
          );
          assert.equal(after.notices.length - before.notices.length, 2);
        });
        await check("a single delivery can arrive with a numeric or international sender", async () => {
          const before = await state();
          const msg = make("incoming-format", "message 2");
          await send(msg, true);
          await send({ ...msg, from: Number(msg.from.slice(1)) });
          const after = await state();
          assert.equal(after.messages.length - before.messages.length, 1);
          assert.equal(after.notices.length - before.notices.length, 1);
        });
        for (const value of ["49123456500", "+49123456501"]) {
          await check(
            "blocked numbers remain silent (" + (value.startsWith("+") ? "historical" : "current") + ")",
            async () => {
              await q("INSERT INTO lukas_telefon_nummern (nummer,stufe) VALUES($1,'gesperrt')", [value]);
              const before = await state();
              const msg = make("blocked-inbound", "do not notify", "+" + value.replace("+", ""));
              await send(msg, true);
              await send(msg);
              const after = await state();
              assert.equal(after.messages.length - before.messages.length, 1);
              assert.equal(after.messages.at(-1).delivery_notice_id, null);
              assert.deepEqual(after.notices, before.notices);
            },
          );
        }
        for (const [label, what, trigger] of [
          ["missing message", "INSERT ON lukas_sms", "RETURN NULL;"],
          ["different body", "INSERT ON lukas_sms", "NEW.text='changed';"],
          ["missing notice", "INSERT ON lukas_meldungen", "RETURN NULL;"],
          ["different notice", "INSERT ON lukas_meldungen", "NEW.text='changed';"],
          ["missing link", "UPDATE OF delivery_notice_id ON lukas_sms", "RETURN NULL;"],
          ["changed message", "UPDATE OF delivery_notice_id ON lukas_sms", "NEW.nummer='different';"],
        ]) {
          await check("roll back an incomplete inbound callback: " + label, async () => {
            const before = await state();
            const msg = make("incoming-loss-" + label.replace(" ", "-"), label);
            await q(
              "CREATE FUNCTION change_inbound() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
                trigger +
                " RETURN NEW; END; $$; CREATE TRIGGER change_inbound BEFORE " +
                what +
                " FOR EACH ROW EXECUTE FUNCTION change_inbound()",
            );
            try {
              await send(msg, false, undefined, 503);
              assert.deepEqual(await state(), before);
            } finally {
              await q(
                "DROP TRIGGER change_inbound ON " +
                  what.split(" ON ")[1] +
                  "; DROP FUNCTION change_inbound()",
              );
            }
            await send(msg);
            await send(msg, true);
            const after = await state();
            assert.equal(after.messages.length - before.messages.length, 1);
            assert.equal(after.notices.length - before.notices.length, 1);
          });
        }
        await check(
          "a provider reference alone cannot link an incoming message to outbound proof",
          async () => {
            const before = await state();
            const msg = make("ref-without-identity", "original only");
            delete msg.message_id;
            await send(msg);
            await send({ ...msg, body: "another one" });
            const after = await state();
            assert.equal(after.messages.length - before.messages.length, 2);
            assert.ok(
              after.messages
                .slice(-2)
                .every((r) => !r.fingerabdruck && !r.anbieter_id && !r.delivery_notice_id),
            );
          },
        );
        await check("an unprotected channel cannot reserve a trusted reference", async () => {
          const before = await state();
          const msg = make("incoming-switch", "untrusted before setup");
          delete process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN;
          try {
            await send(msg, true, "");
          } finally {
            process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN = token;
          }
          await send(msg);
          await send(msg, true);
          const after = await state();
          assert.equal(after.messages.length - before.messages.length, 2);
          assert.equal(after.messages.at(-2).fingerabdruck, null);
          assert.match(after.messages.at(-1).fingerabdruck, /^inbound:v1:[0-9a-f]{64}$/);
          assert.ok(after.messages.at(-1).delivery_notice_id);
        });
        await check("contact metadata remains in the owner view without entering logs", async () => {
          const { anfrageVonWebsite: receive } = await import("../../src/lib/notify.ts");
          const email = "notice-test@example.invalid";
          const entry = await receive({ name: "Example", email, projektart: "Test", nachricht: "Reply" });
          assert(entry.text.includes(email));
        });
        assert.equal(attempts, 0);
        assert.equal((await q("SELECT count(*)::int AS count FROM lukas_aktionen")).rows[0].count, actions);
      }
    } finally {
      globalThis.fetch = loopback;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "incoming SMS repeat protection");
}
