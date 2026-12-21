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
    Object.assign(process.env, { CLICKSEND_USERNAME: "dummy", CLICKSEND_API_KEY: "local-only" });
    const key = "LUKAS_SMS_REPORT_REMINDER_MINUTES";
    delete process.env[key];
    const { sendSms } = await import("../../src/lib/sms.ts");
    const { recoverSmsAlerts, smsLinks, markSmsAlertRead, checkSmsDelivery } =
      await import("../../src/lib/sms-delivery.ts");
    const { markOrphanedActions } = await import("../../src/lib/action-ledger.ts");
    const number = "+49123456782";
    const submitted = [],
      lookups = [];
    let report;
    const age = (id, seconds) =>
      q("UPDATE lukas_sms SET created_at=statement_timestamp()-$2::int * interval '1 second' WHERE id=$1", [
        id,
        seconds,
      ]);
    const read = async (id) => (await q("SELECT * FROM lukas_sms WHERE id=$1", [id])).rows[0];
    const notices = async (id) =>
      (await q("SELECT * FROM lukas_meldungen WHERE betreff=$1 ORDER BY id", ["SMS #" + id])).rows;
    const send = async (key, source = "dashboard") => {
      const text = "Private body " + key;
      const result = await sendSms({ an: number, text, quelle: source });
      assert.equal(result.status, "SUCCESS");
      const {
        rows: [row],
      } = await q("SELECT * FROM lukas_sms WHERE text=$1", [text]);
      return row.id;
    };
    globalThis.fetch = async (target, options) => {
      if (options.method === "POST") {
        assert.equal(target, "https://rest.clicksend.com/v3/sms/send");
        const [{ to, body }] = JSON.parse(options.body).messages;
        submitted.push(body);
        return Response.json({
          response_code: "SUCCESS",
          data: { messages: [{ to, status: "SUCCESS", message_id: "demo-" + submitted.length }] },
        });
      }
      assert.equal(options.method, "GET");
      lookups.push(target);
      assert.equal(target, "https://rest.clicksend.com/v3/sms/receipts/" + report.message_id);
      return Response.json({ http_code: 200, response_code: "SUCCESS", data: report });
    };
    const receive = async (id, code) => {
      const row = await read(id);
      report = {
        message_id: row.anbieter_id,
        status_code: code,
        error_code: 0,
        timestamp: Math.floor(Date.now() / 1000),
        to: number,
      };
      return checkSmsDelivery({ id });
    };
    const sweep = async () => {
      const before = [submitted.length, lookups.length];
      await Promise.all([markOrphanedActions(), recoverSmsAlerts(), recoverSmsAlerts(), recoverSmsAlerts()]);
      assert.deepEqual([submitted.length, lookups.length], before, "background check contacted a gateway");
    };
    const notice = async (id, status, count = 1) => {
      const list = await notices(id);
      assert.equal(list.length, count);
      const n = list.at(-1);
      const sms = await read(id);
      assert.equal(n.id, sms.delivery_notice_id);
      assert.equal(n.dringend, status !== "pending");
      assert.equal(n.status, "offen");
      assert.equal(n.gelesen, false);
      assert.equal(n.antwort, null);
      for (const field of [sms.nummer, sms.text, sms.anbieter_id])
        assert.ok(!(n.text + n.betreff).includes(field));
      const [item] = await smsLinks([n]);
      assert.equal(item.smsId, id);
      assert.equal(item.smsStatus, status);
      return n.id;
    };
    await check(
      "disabled, out-of-range and legacy submissions never acquire a retroactive deadline",
      async () => {
        const ids = [];
        for (const v of [undefined, "", "0", "4", "5.5", "5min", "10081", "1e2", "-5", "123456789012345"]) {
          if (v !== undefined) process.env[key] = v;
          const id = await send("invalid [" + v + "]");
          ids.push(id);
          await age(id, 1200000);
        }
        process.env[key] = "5";
        await sweep();
        for (const id of ids) {
          assert.deepEqual(await notices(id), []);
          assert.ok((await read(id)).delivery_reminder_minutes == null);
        }
      },
    );
    await check(
      "silence is pending, never a failure or a new submission, even with concurrent sweeps",
      async () => {
        process.env[key] = "5";
        const id = await send("silent");
        await age(id, 301);
        await sweep();
        const saved = await notice(id, "pending");
        assert.equal((await read(id)).delivery_state, null);
        assert.equal((await read(id)).delivery_checked_at, null);
        await sweep();
        assert.equal(await notice(id, "pending"), saved);
        assert.equal(await markSmsAlertRead(saved), true);
        await sweep();
        assert.equal((await notices(id)).length, 1);
        assert.equal((await notices(id))[0].gelesen, true);
        assert.equal(await receive(id, 301), "recorded");
        assert.notEqual(await notice(id, "failed", 2), saved);
        await sweep();
        await notice(id, "failed", 2);
      },
    );
    await check(
      "the original delay survives a configuration change and the database controls the deadline",
      async () => {
        process.env[key] = " 10080 ";
        const id = await send("fixed", "lukas");
        process.env[key] = "5";
        await age(id, 604740);
        await sweep();
        assert.deepEqual(await notices(id), []);
        await age(id, 604801);
        delete process.env[key];
        await sweep();
        assert.deepEqual(await notices(id), []);
        process.env[key] = "5";
        await sweep();
        await notice(id, "pending");
      },
    );
    for (const code of [200, 300])
      await check("a provisional " + code + " still needs a final report", async () => {
        process.env[key] = "5";
        const id = await send("pending " + code);
        await age(id, 600);
        assert.equal(await receive(id, code), "recorded");
        await sweep();
        const saved = await notice(id, "pending");
        assert.equal((await read(id)).delivery_code, code);
        assert.equal(await receive(id, 201), "recorded");
        await sweep();
        const [retired] = await notices(id);
        assert.equal(retired.id, saved);
        assert.equal(retired.status, "erledigt");
        assert.equal((await smsLinks([retired]))[0].smsStatus, "delivered");
      });
    await check("a final report before the deadline rules out a future reminder", async () => {
      process.env[key] = "5";
      const id = await send("on time");
      assert.equal(await receive(id, 201), "recorded");
      await age(id, 901);
      await sweep();
      assert.deepEqual(await notices(id), []);
    });
    await check("reading a stale reminder cannot dismiss a late failure or authorize a retry", async () => {
      process.env[key] = "5";
      const id = await send("late failure");
      await age(id, 600);
      await sweep();
      const [{ id: old }] = await notices(id);
      assert.equal(await receive(id, 301), "recorded");
      assert.equal(await markSmsAlertRead(old), false, "a stale acknowledgement closed a real failure");
      const next = await notice(id, "failed", 2);
      assert.notEqual(next, old);
      assert.equal((await notices(id))[0].status, "erledigt");
      assert.equal((await notices(id))[0].antwort, null);
      assert.equal((await notices(id))[0].gelesen, true);
      assert.equal(await markSmsAlertRead(next), true);
      await sweep();
      assert.equal((await notices(id)).length, 2);
    });
    await check("a missing report remains local and cannot enter the urgent email queue", async () => {
      process.env[key] = "5";
      const id = await send("no alarm");
      await age(id, 400);
      await sweep();
      const [m] = await notices(id);
      assert.equal(m.dringend, false);
      assert.equal(m.alarmiert_at, null);
      assert.equal((await smsLinks([m]))[0].smsStatus, "pending");
      assert.equal((await smsLinks([{ ...m, dringend: true }]))[0].smsId, undefined);
      assert.equal((await smsLinks([{ ...m, text: "Unverified reminder" }]))[0].smsId, undefined);
    });
    await check(
      "a late delivery automatically retires its obsolete reminder without operator feedback",
      async () => {
        process.env[key] = "5";
        const id = await send("late delivery");
        await age(id, 400);
        await sweep();
        const [m] = await notices(id);
        assert.equal(await receive(id, 201), "recorded");
        assert.equal(await markSmsAlertRead(m.id), false);
        await sweep();
        const closed = await notices(id);
        assert.equal(closed.length, 1);
        assert.equal(closed[0].status, "erledigt");
        assert.equal(closed[0].gelesen, true);
        assert.equal(closed[0].antwort, null);
        const { newReplies } = await import("../../src/lib/notify.ts");
        assert.equal(await newReplies(), "");
      },
    );
    await check("an acknowledgement racing a failure can resolve only the earlier reminder", async () => {
      process.env[key] = "5";
      for (let i = 0; i < 8; i++) {
        const id = await send("parallel " + i);
        await age(id, 400);
        await sweep();
        const saved = await notice(id, "pending");
        const [result] = await Promise.all([receive(id, 301), markSmsAlertRead(saved), recoverSmsAlerts()]);
        assert.equal(result, "recorded");
        assert.notEqual(await notice(id, "failed", 2), saved);
        assert.equal(await markSmsAlertRead(saved), false);
      }
    });
    await check("a locked message waits for the next sweep without blocking the others", async () => {
      process.env[key] = "5";
      const first = await send("locked"),
        other = await send("available");
      for (const id of [first, other]) await age(id, 301);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM lukas_sms WHERE id=$1 FOR UPDATE", [first]);
        assert.equal((await recoverSmsAlerts()).created, 1);
        assert.deepEqual(await notices(first), []);
        await notice(other, "pending");
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      await sweep();
      await notice(first, "pending");
    });
    await check("a lost retirement rolls back the report and leaves the original reminder open", async () => {
      process.env[key] = "5";
      const id = await send("retire failure");
      await age(id, 301);
      await sweep();
      const saved = await notice(id, "pending");
      await q(`CREATE FUNCTION suppress_close() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RETURN NULL; END; $$;
        CREATE TRIGGER suppress_close BEFORE UPDATE OF status ON lukas_meldungen
        FOR EACH ROW EXECUTE FUNCTION suppress_close()`);
      try {
        await assert.rejects(receive(id, 301), /Unconfirmed notice acknowledgement/);
        assert.equal((await read(id)).delivery_state, null);
        assert.equal(await notice(id, "pending"), saved);
      } finally {
        await q("DROP TRIGGER suppress_close ON lukas_meldungen");
      }
      assert.equal(await receive(id, 301), "recorded");
      assert.notEqual(await notice(id, "failed", 2), saved);
    });
    await check("a delayed webhook and a manual check reuse a single stored reminder", async () => {
      process.env[key] = "5";
      const id = await send("pending report after warning");
      await age(id, 301);
      await sweep();
      const saved = await notice(id, "pending");
      assert.equal(await receive(id, 200), "recorded");
      const { anbieter_id } = await read(id);
      const status = await checkSmsDelivery({ reference: anbieter_id });
      assert.equal(status, "unchanged");
      await sweep();
      assert.equal(await notice(id, "pending"), saved);
    });
    await check(
      "a transaction that loses the reminder link leaves no orphan and retries the notice only",
      async () => {
        process.env[key] = "5";
        const id = await send("storage outage");
        await age(id, 600);
        await q(`CREATE FUNCTION suppress_link() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RETURN NULL; END; $$;
        CREATE TRIGGER suppress_link BEFORE UPDATE OF delivery_notice_id ON lukas_sms
        FOR EACH ROW EXECUTE FUNCTION suppress_link()`);
        try {
          const { failed } = await recoverSmsAlerts();
          assert.equal(failed, 1);
          assert.equal((await read(id)).delivery_notice_id, null);
          assert.deepEqual(await notices(id), []);
        } finally {
          await q("DROP TRIGGER suppress_link ON lukas_sms");
        }
        await sweep();
        await notice(id, "pending");
      },
    );
    assert.equal(new Set(submitted).size, submitted.length, "a reminder repeated the original submission");
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Missing or provisional delivery reports");
}
