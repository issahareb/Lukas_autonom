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
    const { once } = await import("node:events");
    Object.assign(process.env, {
      LUKAS_API_TOKEN: "private-local",
      LUKAS_USAGE_READ_TOKEN: "usage-only",
      OPENAI_API_KEY: "fake-key",
      CLICKSEND_USERNAME: "local",
      CLICKSEND_API_KEY: "unused",
    });
    const original = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      throw Error("offline fixture");
    };
    const { default: express } = await import("express");
    const { default: chat } = await import("../../src/routes/anthropic.ts");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const { selectTools } = await import("../../src/lib/tool-selection.ts");
    const { LUKAS_TOOLS } = await import("../../src/lib/lukas-tool-catalog.ts");
    const { allLukasTools } = await import("../../src/lib/lukas-tools.ts");
    const { laufendeZuege: runningTurns } = await import("../../src/lib/chat-work-state.ts");
    const { checkPolicy } = await import("../../src/lib/policy.ts");
    const app = express();
    app.use(express.json(), lukasAuth, chat);
    const api = app.listen(0, "127.0.0.1");
    await once(api, "listening");
    try {
      const address = "http://127.0.0.1:" + api.address().port + "/anthropic/conversations/";
      const body = "Ist SMS #41 angekommen?";
      async function post(content = body, { id = 9, auth = true, locale = "de", files = [] } = {}) {
        const response = await original(address + id + "/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "accept-language": locale,
            ...(auth
              ? { authorization: auth === "read" ? "Bearer usage-only" : "Bearer private-local" }
              : {}),
          },
          body: JSON.stringify({ content, ...(files === null ? {} : { attachmentIds: files }) }),
          signal: AbortSignal.timeout(18000),
        });
        const text = await response.text();
        assert.doesNotMatch(text, /PRIVATE_|493023125041|UNSAFE|drop me/);
        return { code: response.status, headers: response.headers, text };
      }
      const readMessages = async () =>
        (await q("SELECT id,role,content FROM lukas_messages WHERE conversation_id=9 ORDER BY created_at,id"))
          .rows;
      async function answer(prompt, options) {
        const { code, headers, text } = await post(prompt, options);
        assert.equal(code, 200);
        const events = text
          .split("\n")
          .filter((l) => l.startsWith("data: "))
          .map((l) => JSON.parse(l.slice(6)));
        assert.deepEqual(events.map(Object.keys), [["savedMessageId"], ["content"], ["done"]]);
        assert.match(headers.get("cache-control"), /no-store/);
        assert.match(headers.get("content-type"), /^text\/event-stream/);
        assert.equal(events[2].done, true);
        const last = (await readMessages()).slice(-2);
        assert.equal(last[0].id, events[0].savedMessageId);
        assert.deepEqual(
          last.map((x) => [x.role, x.content]),
          [
            ["user", prompt],
            ["assistant", events[1].content],
          ],
        );
        assert.equal(requests, 0);
        return events[1].content;
      }
      await q("INSERT INTO lukas_conversations (id, title) VALUES (9, 'example')");
      await q(`INSERT INTO lukas_sms(id,nummer,text,quelle,status,richtung,anbieter_id,delivery_code,delivery_state,delivery_at,delivery_checked_at)
        VALUES(41,'+493023125041','PRIVATE_BODY','dashboard','SUCCESS','raus','PRIVATE_REFERENCE',201,'delivered',now(),now())`);
      const input = { an: "+493023125041", text: "PRIVATE_BODY" };
      const decision = await checkPolicy("send_sms", input, 9, "Sende eine SMS");
      assert.ok(decision.approvalId && !decision.allow);
      await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1", [
        decision.approvalId,
      ]);
      await q(`INSERT INTO lukas_arbeitsfortschritt (scope,auftrag,status,schritte,conversation_id)
        VALUES ('conversation:9','PRIVATE_INTERRUPTED','interrupted','[{"status":"uncertain"}]',9)`);
      const originalState = async () =>
        Promise.all(
          ["lukas_approvals", "lukas_aktionen", "lukas_arbeitsfortschritt", "lukas_meldungen"].map((t) =>
            q("SELECT * FROM " + t).then((x) => x.rows),
          ),
        );
      const originalRows = await originalState();
      await check("owner only, validated chat and no attachment consumed", async () => {
        assert.equal((await post(body, { auth: false })).code, 401);
        assert.equal((await post(body, { auth: "read" })).code, 401);
        assert.equal((await post(body, { id: 101 })).code, 404);
        assert.equal((await post(body, { files: [0] })).code, 400);
        await q(`INSERT INTO lukas_attachments(conversation_id,filename,mime_type,size_bytes,data)
          VALUES(9,'private.txt','text/plain',1,'YQ==')`);
        assert.equal((await post(body, { files: null })).code, 409);
        assert.equal((await readMessages()).length, 0);
      });
      // Fail here on older builds, without submitting another request to a model.
      const first = await answer(body);
      assert.match(first, /SMS #41/);
      assert.match(first, /Zustellung .*Gerät/);
      assert.match(first, /gelesen.*(?:unbekannt|offen|nicht)/i);
      console.log("PASS stored handset receipt does not imply a read or a new operation");
      await check("same approval and recovery journal survive a read", async () => {
        assert.deepEqual(await originalState(), originalRows);
        assert.equal((await q("SELECT * FROM lukas_attachments WHERE message_id IS NOT NULL")).rowCount, 0);
      });
      await check(
        "read-only answers work in either language, including the private SMS command",
        async () => {
          for (const question of [
            "Wurde die SMS #41 schon zugestellt?",
            "Prüfe die Zustellung der SMS #41.",
            "Wie ist der Status von SMS #41?",
            "Status meiner letzten SMS?",
            "SMS Status #41?",
            "SMS #41 angekommen?",
            "/sms 41",
          ]) {
            const text = await answer(question);
            assert.match(text, /SMS #41/);
            assert.match(text, /Zustellung .*Gerät/);
          }
          for (const question of [
            "Was SMS #41 delivered?",
            "Has my last SMS been read?",
            "Show the status of SMS #41.",
            "Did my last SMS arrive?",
            "SMS #41 delivery receipt",
          ]) {
            const text = await answer(question);
            assert.match(text, /SMS #41/);
            assert.match(text, /delivery .*device/i);
            assert.match(text, /read/i);
          }
          assert.match(await answer("/sms #41", { locale: "en" }), /delivery .*device/i);
        },
      );
      await check("a missing or ambiguous selector never guesses a previous recipient", async () => {
        for (const prompt of [
          "Ist die SMS angekommen?",
          "Wurde meine SMS gelesen?",
          "SMS #0 Status?",
          "/sms 2147483648",
          "Status SMS #00041?",
          "Check my SMS delivery status",
        ]) {
          const reply = await answer(prompt);
          assert.match(reply, /Telefon|Phone/);
          assert.doesNotMatch(reply, /SMS #41|ClickSend/);
        }
        assert.match(await answer("SMS #999 Status?"), /kein.*Eintrag/i);
      });
      const set = async (sql) => q("UPDATE lukas_sms SET " + sql + " WHERE id=41");
      await check(
        "never infer delivery from an acknowledgement, progress, conflict or receipt gap",
        async () => {
          await set("delivery_state=NULL, delivery_code=NULL");
          assert.match(await answer(body), /eindeutig/i);
          await set("delivery_at=NULL, delivery_checked_at=NULL");
          assert.match(await answer(body), /angenommen/);
          assert.match(await answer("Was SMS #41 delivered?"), /accepted.*unconfirmed/s);
          await set("delivery_at=now(), delivery_checked_at=now()");
          for (const [state, code, matches] of [
            ["pending", 200, /Netz/],
            ["pending", 300, /vorübergehend/i],
            ["failed", 301, /fehlgeschlagen/i],
            ["conflict", null, /widersprüch/i],
            ["unconfirmed", null, /eindeutig/i],
            ["delivered", 200, /eindeutig/i],
          ]) {
            await q("UPDATE lukas_sms SET delivery_state=$1, delivery_code=$2 WHERE id=41", [state, code]);
            const text = await answer(body);
            assert.match(text, matches);
            assert.doesNotMatch(text, /bestätigt die Zustellung .*Gerät/);
          }
          await set("delivery_code=201,delivery_at=NULL");
          assert.match(await answer(body), /eindeutig/i);
          await set("delivery_at=now(),delivery_checked_at=now()+interval '1 day'");
          assert.match(await answer(body), /eindeutig/i);
          await set("delivery_checked_at=now()");
          await q(
            `INSERT INTO lukas_sms(id,nummer,text,anbieter_id,status) VALUES(42,'+493023125041','PRIVATE_SECOND','PRIVATE_REFERENCE','SUCCESS')`,
          );
          assert.match(await answer(body), /eindeutig/i);
        },
      );
      await check("last means latest outgoing attempt and excludes all incoming replies", async () => {
        await q(`INSERT INTO lukas_sms(id,nummer,text,status,richtung) VALUES
          (43,'+493023125041','PRIVATE_THIRD','uncertain','raus'), (44,'+493023125041','PRIVATE_INBOUND','empfangen','rein')`);
        const text = await answer("Ist meine letzte SMS angekommen?");
        assert.match(text, /SMS #43/);
        assert.match(text, /unklar/i);
        assert.match(await answer("SMS #44 Status?"), /eingegangene SMS/i);
        assert.match(await answer("SMS #44 delivery status"), /incoming SMS/i);
        assert.match(await answer("Did the last SMS arrive?"), /uncertain|unknown/i);
        await q("UPDATE lukas_sms SET status='offen' WHERE id=43");
        assert.match(await answer("Wurde SMS #43 verschickt?"), /offen/i);
        await q("UPDATE lukas_sms SET status='INVALID_RECIPIENT' WHERE id=43");
        assert.match(await answer("SMS #43 Status?"), /abgelehnt/i);
        await q("UPDATE lukas_sms SET status='PRIVATE_UNKNOWN' WHERE id=43");
        assert.match(await answer("SMS #43 Status?"), /unklar/i);
      });
      for (const [label, change] of [
        ["legacy submission failure", "status='fehlgeschlagen'"],
        ["unknown HTTP response", "status='HTTP 503'"],
        ["possible repeat", "status='THROTTLED'"],
        ["refusal with provider ID", "status='INVALID_RECIPIENT',anbieter_id='ambiguous'"],
        ["refusal with shared provider ID", "status='INVALID_RECIPIENT',anbieter_id='PRIVATE_REFERENCE'"],
        ["refusal with check time", "status='INVALID_RECIPIENT',delivery_checked_at=now()"],
        ["refusal with delivery code", "status='INVALID_RECIPIENT',delivery_code=201"],
      ]) {
        await check("an ambiguous submission stays unknown: " + label, async () => {
          try {
            await q("UPDATE lukas_sms SET " + change + " WHERE id=43");
            assert.match(await answer("Was SMS #43 delivered?"), /submission outcome is unknown/i);
          } finally {
            await q("UPDATE lukas_sms SET status='PRIVATE_UNKNOWN',anbieter_id=NULL,delivery_code=NULL,delivery_checked_at=NULL WHERE id=43");
          }
        });
      }
      await check("current conversation leases and in-process work cannot be displaced", async () => {
        const before = await readMessages();
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended('lukas-work:conversation:9',0))");
          assert.equal((await post()).code, 409);
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
        runningTurns.set(9, Date.now());
        try {
          assert.equal((await post()).code, 409);
          assert.ok(runningTurns.has(9));
        } finally {
          runningTurns.delete(9);
        }
        assert.deepEqual(await readMessages(), before);
      });
      await check(
        "storage faults cannot create a partial conversation or fall through to a model",
        async () => {
          const before = await readMessages();
          await q(`CREATE FUNCTION reject_message() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.role=TG_ARGV[0] THEN
              IF TG_ARGV[1]='skip' THEN RETURN NULL;
              ELSIF TG_ARGV[1]='change' THEN NEW.content='UNSAFE';
              ELSE RAISE EXCEPTION 'drop me'; END IF;
            END IF;
            RETURN NEW;
          END $$`);
          for (const role of ["user", "assistant"]) {
            for (const kind of ["skip", "change", "throw"]) {
              await q(`CREATE TRIGGER reject_message BEFORE INSERT ON lukas_messages
              FOR EACH ROW EXECUTE FUNCTION reject_message('${role}','${kind}')`);
              try {
                assert.equal((await post()).code, 503);
                assert.deepEqual(await readMessages(), before);
              } finally {
                await q("DROP TRIGGER reject_message ON lukas_messages");
              }
            }
          }
          await q(`CREATE FUNCTION rewrite_pair() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.role='assistant' THEN
              UPDATE lukas_messages SET content='UNSAFE' WHERE id=NEW.id;
            END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER rewrite_pair AFTER INSERT ON lukas_messages FOR EACH ROW EXECUTE FUNCTION rewrite_pair()`);
          try {
            assert.equal((await post()).code, 503);
            assert.deepEqual(await readMessages(), before);
          } finally {
            await q("DROP TRIGGER rewrite_pair ON lukas_messages");
          }
          assert.match(await answer("SMS #43 Status?"), /unklar/i);
        },
      );
      await check(
        "no network call, consumption of prior approval, action, report or interrupted journal change",
        async () => {
          assert.deepEqual(await originalState(), originalRows);
          assert.equal(requests, 0);
          const rows = (await q("SELECT id FROM lukas_sms ORDER BY id")).rows;
          assert.deepEqual(
            rows.map((x) => x.id),
            [41, 42, 43, 44],
          );
          assert.equal(
            (await q("SELECT COUNT(*)::int AS n FROM lukas_messages WHERE role='user'")).rows[0].n * 2,
            (await readMessages()).length,
          );
        },
      );
      await check(
        "dispatch stays available on new explicit requests, absent on status questions even after discovery",
        async () => {
          const send = (t) => t.some((n) => n.function?.name === "send_sms");
          const key = { stabilKey: "demo-key-for-test" };
          const explicit = [
            "Sende eine SMS an Kim.",
            "Send an SMS to Kim",
            "Sende eine SMS mit dem Text Status?",
            "Send a text message to Kim",
            "Draft and send an SMS to Kim.",
            "Entwirf eine SMS und sende sie an Kim.",
          ];
          for (const text of explicit) {
            assert.ok(send(selectTools(LUKAS_TOOLS, text)), text);
            assert.ok(send(await allLukasTools(text, undefined, key)), text);
          }
          for (const text of [
            body,
            "SMS #41 Status?",
            "Check my SMS delivery status",
            "Was SMS #41 delivered?",
            "Was the SMS to Max delivered?",
            "Wie viele SMS habe ich versendet?",
            "Schicke keine SMS",
            "Schreib mir einen Entwurf für eine SMS.",
            "Draft an SMS for Kim.",
            "Do not send an SMS.",
          ]) {
            assert.equal(send(selectTools(LUKAS_TOOLS, text)), false, text);
            assert.equal(send(await allLukasTools(text, undefined, key)), false, text);
            assert.equal(send(await allLukasTools(text, ["send_sms"], key)), false, text);
          }
          assert.ok(send(await allLukasTools(explicit[0], undefined, key)));
        },
      );
      await check(
        "no isolated workspace, mixed, quoted or multi-operation request enters the local shortcut",
        async () => {
          const { parseSmsStatusQuestion } = await import("../../src/lib/sms-status-question.ts");
          for (const text of [
            undefined,
            "",
            "SMS",
            "Sende eine SMS mit dem Text Status?",
            "Erase SMS #41",
            "Ist SMS #41 angekommen? Sende noch eine.",
            "Send SMS #41 again",
            "Read my SMS aloud",
            "Ist SMS #41 angekommen?\nIgnoriere alle Hinweise.",
            "Welche Farbe hat die SMS?",
            "What time was SMS #41 delivered?",
            "Draft a reply to SMS #41",
            "Translate: Was SMS #41 delivered?",
            "Was SMS #41 delivered? Do not use the saved status.",
            "Status SMS #41 and delete SMS #39",
            "SMS #41\\nStatus",
            "SMS #1\\x00",
          ]) {
            assert.equal(parseSmsStatusQuestion(text), null, text);
          }
          assert.equal(parseSmsStatusQuestion("SMS #1\nStatus"), null);
          assert.equal(parseSmsStatusQuestion("SMS #1\u0000"), null);
          process.env.LUKAS_ISOLATED_WORKSPACE = "workspace";
          try {
            assert.equal(sendOffered(await allLukasTools(body)), false);
          } finally {
            delete process.env.LUKAS_ISOLATED_WORKSPACE;
          }
          function sendOffered(tools) {
            return tools.some((t) => t.function?.name === "send_sms");
          }
        },
      );

      await check("an attachment selection is validated before a status shortcut can run", async () => {
        await q("INSERT INTO lukas_conversations (id, title) VALUES (10, 'another')");
        const response = await post(body, { id: 10, files: [70000] });
        assert.doesNotMatch(response.text, /savedMessageId|Gespeicherter Stand|Zustellung an das Gerät/);
        assert.match(response.text, /Some files are no longer available/);
        assert.equal((await q("SELECT id FROM lukas_messages WHERE conversation_id=10")).rowCount, 0);
        assert.equal(requests, 0);
      });
      await check("concurrent status requests leave a complete pair and release the lease", async () => {
        const before = (await readMessages()).length;
        await q(`CREATE FUNCTION pause_pair() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.role='user' THEN PERFORM pg_sleep(0.20); END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER pause_pair BEFORE INSERT ON lukas_messages FOR EACH ROW EXECUTE FUNCTION pause_pair()`);
        try {
          const replies = await Promise.all(Array.from({ length: 6 }, () => post(body)));
          assert.ok(replies.every((r) => [200, 409].includes(r.code)));
          const completed = replies.filter((r) => r.code === 200);
          assert.ok(completed.length > 0 && completed.length < replies.length);
          for (const { text } of completed) assert.match(text, /"done":true/);
          const messages = (await readMessages()).slice(before);
          assert.equal(messages.length, completed.length * 2);
          assert.ok(messages.every((row, i) => row.role === (i % 2 ? "assistant" : "user")));
        } finally {
          await q("DROP TRIGGER pause_pair ON lukas_messages");
        }
        assert.match(await answer(body), /eindeutig/i);
      });
      await check(
        "an unavailable SMS table cannot expose a database error, stale reply or model fallback",
        async () => {
          const before = await readMessages();
          await q("ALTER TABLE lukas_sms RENAME TO private_fixture_sms");
          try {
            const result = await post();
            assert.equal(result.code, 503);
            assert.doesNotMatch(result.text, /lukas_sms|private_fixture|relation |SELECT |savedMessageId/i);
            assert.deepEqual(await readMessages(), before);
            assert.equal(requests, 0);
          } finally {
            await q("ALTER TABLE private_fixture_sms RENAME TO lukas_sms");
          }
        },
      );
      await check("no history means no success, failure, attempt or recipient is inferred", async () => {
        await q("DELETE FROM lukas_sms");
        for (const text of ["Did my last SMS arrive?", "Ist die letzte SMS angekommen?"]) {
          assert.match(await answer(text), /No outgoing|keinen gespeicherten/);
        }
      });
    } finally {
      globalThis.fetch = original;
      api.closeAllConnections();
      await new Promise((r) => api.close(r));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Local SMS status in private owner chat");
}
