// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, [
      "--import",
      "tsx",
      fileURLToPath(import.meta.url),
      "worker",
    ]);
    const summary = report
      .split("\n")
      .filter((line) => line.startsWith("PASS"));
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
    const { parseDayCommand, readDay, formatDay } =
      await import("../../src/lib/day-briefing.ts");
    const day = parseDayCommand("/today Europe/Berlin");
    const calendar = async (now, selection = day) =>
      readDay(pool, selection.timeZone, new Date(now));
    await check(
      "only explicit owner commands select a validated timezone",
      async () => {
        assert.deepEqual(day, { language: "en", timeZone: "Europe/Berlin" });
        assert.deepEqual(parseDayCommand(" /heute "), {
          language: "de",
          timeZone: "Europe/Berlin",
        });
        assert.equal(parseDayCommand("/TODAY UTC").timeZone, "UTC");
        assert.equal(
          parseDayCommand("/today America/New_York").timeZone,
          "America/New_York",
        );
        for (const plain of [
          "today",
          "Plan today",
          "/todayish",
          "tell me /heute",
          "yes",
          "/sms 12",
          null,
        ]) {
          assert.equal(parseDayCommand(plain), null);
        }
        for (const invalid of [
          "/today Invalid_City",
          "/heute UTC\nmore",
          "/today Europe/Berlin plus work",
          "/today ../foo",
          "/today Etc/bad",
          "/heute " + "a".repeat(150),
        ]) {
          assert.equal(parseDayCommand(invalid)?.timeZone, null);
        }
      },
    );
    const insertCall = async (id, at, status = "geplant") =>
      q(
        "INSERT INTO lukas_rueckrufe (id,nummer,anlass,faellig_am,status,updated_at) VALUES ($1,'493023125041','PRIVATE_REASON',$2,$3,$2)",
        [id, at, status],
      );
    const insertApproval = async (id, status, at) =>
      q(
        "INSERT INTO lukas_approvals(id,tool,risk_tier,arguments_hash,arguments_preview,expires_at,status) VALUES($1,'PRIVATE_TOOL','R2','PRIVATE_HASH','PRIVATE_PREVIEW',$2,$3)",
        [id, at, status],
      );
    const insertRecurring = async (id, active, at) =>
      q(
        "INSERT INTO lukas_dauerauftraege (id,titel,auftrag,plan,aktiv,naechster_lauf) VALUES ($1,'PRIVATE_TITLE','PRIVATE_ACTION','{}',$2,$3)",
        [id, active, at],
      );
    const stamp = "2026-03-29T00:00:00Z";
    const snapshot = async () =>
      Promise.all(
        [
          "lukas_rueckrufe",
          "lukas_dauerauftraege",
          "lukas_approvals",
          "lukas_telefon_anfragen",
          "lukas_notstopp",
          "lukas_aktionen",
          "lukas_meldungen",
          "lukas_arbeitsfortschritt",
        ].map((table) =>
          q("SELECT * FROM " + table + " ORDER BY 1").then((r) => r.rows),
        ),
      );
    const safe = (value) =>
      assert.doesNotMatch(
        JSON.stringify(value),
        /PRIVATE_|493023125041|491551111111|PRIVATE_NAME|03023125041/i,
      );
    await check(
      "an empty calendar labels its local coverage and does not infer a free external calendar",
      async () => {
        const empty = await calendar(stamp);
        assert.equal(empty.upcoming.length, 0);
        assert.equal(empty.pending, 0);
        const text = formatDay(empty, day);
        assert.match(text, /no further|nothing else/i);
        assert.match(text, /external calendar/i);
      },
    );
    await insertCall("PRIVATE_PREV", "2026-03-28T19:00:00Z");
    await insertCall("PRIVATE_NOW", stamp);
    await insertCall("PRIVATE_FUTURE", "2026-03-29T12:05:00Z");
    await insertCall("PRIVATE_NEXT", "2026-03-29T22:00:00Z");
    await insertCall("PRIVATE_CANCEL", "2026-03-29T03:00:00Z", "storniert");
    await insertCall("PRIVATE_BLOCK", "2026-03-29T02:00:00Z", "blockiert");
    await insertCall("PRIVATE_SKIP", "2026-03-28T23:11:00Z", "verpasst");
    await insertCall("PRIVATE_UNKNOWN", "2026-03-28T23:16:00Z", "unklar");
    await insertCall("PRIVATE_OLD", "2026-03-28T22:59:59Z", "unklar");
    await insertRecurring(1, true, "2026-03-28T23:59:59Z");
    await insertRecurring(2, false, "2026-03-29T14:00:00Z");
    await insertRecurring(3, true, "2026-03-29T21:59:59Z");
    await insertRecurring(4, true, "2026-03-29T22:00:00Z");
    await insertApproval(11, "pending", stamp);
    await insertApproval(12, "allowed", "2026-03-29T19:00:00Z");
    await insertApproval(13, "pending", "2026-03-29T09:00:00Z");
    await insertApproval(14, "pending", "2026-03-29T22:00:00Z");
    await q(`INSERT INTO lukas_telefon_anfragen(session_id,nummer,status,zusammenfassung) VALUES
     ('test-1','491551111111','neu','PRIVATE_NUMBER'),
     ('test-2','493023125041','neu','PRIVATE_QUESTION'),
     ('test-3','493023125041','in_bearbeitung','PRIVATE_NAME'),
     ('test-4','493023125041','erledigt','PRIVATE_NOTE'),
     ('test-5','493023125041','archiviert','PRIVATE_CALL')`);
    await q(
      "INSERT INTO lukas_phone_inbox_settings(id,personal_number) VALUES(1,'491551111111') ON CONFLICT(id) DO UPDATE SET personal_number=EXCLUDED.personal_number",
    );
    await q(
      "INSERT INTO lukas_notstopp(id,aktiv,grund) VALUES(1,true,'PRIVATE_STOP') ON CONFLICT(id) DO UPDATE SET aktiv=true,grund=EXCLUDED.grund",
    );
    await check(
      "a 23 hour local day excludes midnight, inactive jobs, expired permissions and personal calls",
      async () => {
        const before = await snapshot();
        const overview = await calendar(stamp);
        safe(overview);
        assert.equal(overview.pending, 2);
        assert.equal(overview.expiring, 1);
        assert.equal(overview.dueCalls, 2);
        assert.equal(overview.dueJobs, 1);
        assert.equal(overview.unsure, 1);
        assert.equal(overview.missed, 1);
        assert.equal(overview.fresh, 1);
        assert.equal(overview.inProgress, 1);
        assert.equal(overview.stopped, true);
        assert.deepEqual(
          overview.upcoming.map((x) => [x.kind, x.id]),
          [
            ["approval", 13],
            ["callback", null],
            ["schedule", 3],
          ],
        );
        for (const selection of [day, parseDayCommand("/heute")]) {
          const text = formatDay(overview, selection);
          safe(text);
          assert.match(text, /11:00/);
          assert.match(text, /14:05/);
          assert.match(text, /23:59/);
          assert.match(text, /#13/);
          assert.match(text, /#3/);
          assert.match(text, /Europe\/Berlin/);
          assert.match(text, /emergency stop|not-stopp/i);
          assert.match(text, /before calling|vor einem erneuten/i);
        }
        assert.deepEqual(await snapshot(), before);
      },
    );
    await check(
      "the same instant on a different continent changes the local day, not the underlying records",
      async () => {
        const other = parseDayCommand("/today America/New_York");
        const data = await calendar(stamp, other);
        assert.equal(data.total, 0);
        assert.equal(data.expiring, 0);
        assert.equal(data.pending, 2);
        assert.equal(data.unsure, 2);
        assert.match(formatDay(data, other), /28 Mar 2026/);
      },
    );
    await check(
      "both copies of a repeated hour appear with different offsets on a 25 hour day",
      async () => {
        await insertCall("a", "2026-10-25T00:30:00Z");
        await insertCall("b", "2026-10-25T01:30:00Z");
        await insertCall("c", "2026-10-25T22:59:00Z");
        await insertCall("d", "2026-10-25T23:00:00Z");
        const data = await calendar("2026-10-24T22:00:00Z");
        assert.equal(data.upcoming.length, 3);
        const text = formatDay(data, day);
        assert.match(text, /02:30.*GMT.2/);
        assert.match(text, /02:30.*GMT.1/);
        assert.match(text, /23:59/);
      },
    );
    await check(
      "long agendas retain the exact total and the earliest six events",
      async () => {
        for (let i = 0; i < 10; i++)
          await insertRecurring(70 + i, true, "2026-08-03T01:0" + i + ":00Z");
        const data = await calendar("2026-08-02T22:00:00Z");
        assert.equal(data.total, 10);
        assert.deepEqual(
          data.upcoming.map((x) => x.id),
          [70, 71, 72, 73, 74, 75],
        );
        assert.match(formatDay(data, day), /4 more/);
      },
    );

    const { once } = await import("node:events");
    Object.assign(process.env, {
      LUKAS_API_TOKEN: "private-local",
      LUKAS_USAGE_READ_TOKEN: "usage-only",
      OPENAI_API_KEY: "fake-key",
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
    const { runningTurns } = await import("../../src/lib/chat-work-state.ts");
    const app = express();
    app.use(express.json(), lukasAuth, chat);
    const api = app.listen(0, "127.0.0.1");
    await once(api, "listening");
    try {
      const url =
        "http://127.0.0.1:" +
        api.address().port +
        "/anthropic/conversations/9/messages";
      async function post(
        content = "/today",
        token = "private-local",
        attachmentIds = [],
      ) {
        const response = await original(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + token,
          },
          body: JSON.stringify({ content, attachmentIds }),
          signal: AbortSignal.timeout(10000),
        });
        const text = await response.text();
        safe(text);
        return { code: response.status, headers: response.headers, text };
      }
      const history = async () =>
        (
          await q(
            "SELECT id,role,content FROM lukas_messages WHERE conversation_id=9 ORDER BY created_at,id",
          )
        ).rows;
      await q(
        "INSERT INTO lukas_conversations(id,title) VALUES (9,'private test')",
      );
      await q(`INSERT INTO lukas_arbeitsfortschritt (scope,auftrag,status,schritte,conversation_id)
        VALUES ('conversation:9','PRIVATE_INTERRUPTED','interrupted','[{"status":"uncertain"}]',9)`);
      const old = await snapshot();
      await check(
        "owner only, no usage-token access and no attachment, workspace or invalid-timezone fallback",
        async () => {
          for (const token of ["", "wrong", "usage-only"])
            assert.equal((await post("/today", token)).code, 401);
          const file = (
            await q(
              "INSERT INTO lukas_attachments(conversation_id,filename,mime_type,size_bytes,data) VALUES(9,'private.txt','text/plain',1,'YQ==') RETURNING id",
            )
          ).rows[0].id;
          assert.equal(
            (await post("/heute", "private-local", [file])).code,
            400,
          );
          assert.equal((await post("/today Not/A_Location")).code, 400);
          process.env.LUKAS_ISOLATED_WORKSPACE = "workspace";
          try {
            assert.equal((await post()).code, 403);
          } finally {
            delete process.env.LUKAS_ISOLATED_WORKSPACE;
          }
          assert.equal(
            (
              await q(
                "SELECT * FROM lukas_attachments WHERE message_id IS NOT NULL",
              )
            ).rowCount,
            0,
          );
          assert.deepEqual(await history(), []);
          assert.equal(requests, 0);
        },
      );
      await check(
        "the two languages return one confirmed message pair with no model or external request",
        async () => {
          for (const [command, label] of [
            ["/today UTC", /Today/],
            ["/heute Europe\/Berlin", /Heute/],
          ]) {
            const res = await post(command);
            assert.equal(res.code, 200);
            assert.match(res.headers.get("cache-control"), /no-store/);
            const events = res.text
              .split("\n")
              .filter((l) => l.startsWith("data: "))
              .map((l) => JSON.parse(l.slice(6)));
            assert.deepEqual(events.map(Object.keys), [
              ["savedMessageId"],
              ["content"],
              ["done"],
            ]);
            assert.equal(events[2].done, true);
            assert.match(events[1].content, label);
            assert.match(events[1].content, /UTC|Europe\/Berlin/);
            const last = (await history()).slice(-2);
            assert.equal(last[0].id, events[0].savedMessageId);
            assert.deepEqual(
              last.map((m) => [m.role, m.content]),
              [
                ["user", command],
                ["assistant", events[1].content],
              ],
            );
          }
          assert.equal((await history()).length, 4);
          assert.equal(requests, 0);
        },
      );
      await check(
        "existing in-process and cross-instance conversation leases prevent interruption",
        async () => {
          const before = await history();
          runningTurns.set(9, Date.now());
          try {
            assert.equal((await post()).code, 409);
            assert.ok(runningTurns.has(9));
          } finally {
            runningTurns.delete(9);
          }
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtextextended('lukas-work:conversation:9',0))",
            );
            assert.equal((await post()).code, 409);
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
          assert.deepEqual(await history(), before);
        },
      );
      await check(
        "a missing record source is not an empty schedule or an invitation to call a model",
        async () => {
          const before = await history();
          await q("ALTER TABLE lukas_rueckrufe RENAME TO private_fixture_day");
          try {
            const r = await post();
            assert.equal(r.code, 503);
            assert.doesNotMatch(
              r.text,
              /lukas_rueckrufe|SELECT |no further|savedMessageId/i,
            );
            assert.deepEqual(await history(), before);
          } finally {
            await q(
              "ALTER TABLE private_fixture_day RENAME TO lukas_rueckrufe",
            );
          }
          assert.equal(requests, 0);
        },
      );
      await check(
        "no action, approval consumption, message acknowledgement or recovery state change",
        async () => {
          assert.deepEqual(await snapshot(), old);
          assert.equal(requests, 0);
        },
      );
    } finally {
      globalThis.fetch = original;
      api.closeAllConnections();
      await new Promise((r) => api.close(r));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Day briefing");
}
