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
  let total = 0;
  const check = async (label, run) => {
    total++;
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    Object.assign(process.env, { CLICKSEND_USERNAME: "dummy", CLICKSEND_API_KEY: "local-fixture" });
    const { sendeSms: submit } = await import("../../src/lib/sms.ts");
    const number = "+49123456781";
    const calls = new Map();
    const send = (text, quelle = "dashboard") => submit({ an: number, text, quelle });
    const refused = { response_code: "INVALID_RECIPIENT" };
    const accepted = { status: "SUCCESS", message_id: "example" };
    const result =
      (body, status = 400) =>
      () =>
        Response.json(body, { status });
    const denials = new Map([
      ["invalid key", [401, "INVALID_CREDENTIALS"]],
      ["unauthorized", [401, "UNAUTHORIZED"]],
      ["denied", [403, "FORBIDDEN"]],
      ["account restrictions", [403, "COUNTRY_NOT_ENABLED"]],
      ["insufficient credit", [400, "INSUFFICIENT_CREDIT"]],
      ["rate limit", [429, "TOO_MANY_REQUESTS"]],
      ["specific refusal", [400, "BAD_REQUEST", "INVALID_SENDER_ID"]],
    ]);
    const ambiguous = new Map([
      ["contradictory status on envelope", result({ ...refused, status: "SUCCESS" })],
      ["contradictory status on payload", result({ ...refused, data: { status: "SUCCESS" } })],
      ["wrong top recipient", result({ ...refused, to: "+49123456782" })],
      ["wrong payload correlation", result({ ...refused, data: { custom_string: "other-1" } })],
      [
        "provider ID with error",
        result({ ...refused, data: { messages: [{ status: "INVALID_RECIPIENT", message_id: "" }] } }),
      ],
      ["timeout after edge", result(refused, 499)],
      ["server reports ambiguity", result({ response_code: "SOMETHING_IS_WRONG" })],
      ["provider reports recent identical SMS", result({ response_code: "THROTTLED" }, 429)],
      ["wrong HTTP label", result({ response_code: "BAD_REQUEST" }, 401)],
      [
        "wrong message type",
        result({ ...refused, data: { messages: [{ message_type: "mms", status: "INVALID_RECIPIENT" }] } }),
      ],
      [
        "changed body",
        result({ ...refused, data: { messages: [{ body: "other", status: "INVALID_RECIPIENT" }] } }),
      ],
      [
        "success with conflicting reference",
        result({ message_id: "different", data: { messages: [accepted] } }, 200),
      ],
      [
        "invalid UTF-8",
        () =>
          new Response(
            Uint8Array.from([
              ...Buffer.from(
                '{"data":{"messages":[{"status":"SUCCESS","message_id":"bad-encoding"}]},"value":"',
              ),
              255,
              ...Buffer.from('"}'),
            ]),
            { status: 200 },
          ),
      ],
      ["client disconnected", () => new Response(null, { status: 499 })],
      ["gateway timeout", result(refused, 408)],
      ["server error", result(refused, 503)],
      ["missing body", () => new Response(null, { status: 400 })],
      ["interrupted JSON", () => new Response('{"data":', { status: 400 })],
      ["HTTP conflict", result({ ...refused, http_code: 200 })],
      ["accepted without ID", result({ response_code: "SUCCESS" })],
      ["success without ID", result({ ...refused, data: { messages: [{ status: "SUCCESS" }] } })],
      ["multiple messages", result({ ...refused, data: { messages: [accepted, { status: "FAILED" }] } })],
      ["wrong result shape", result({ ...refused, data: { messages: accepted } })],
      ["message has ID", result({ ...refused, data: { messages: [accepted] } })],
      ["envelope has ID", result({ ...refused, message_id: "example" })],
      ["payload has ID", result({ ...refused, data: { message_id: "example" } })],
      [
        "wrong recipient",
        result({ ...refused, data: { messages: [{ to: "+49123456782", status: "INVALID_RECIPIENT" }] } }),
      ],
      [
        "wrong correlation",
        result({ ...refused, data: { messages: [{ custom_string: "other", status: "INVALID_RECIPIENT" }] } }),
      ],
      ["provider reports timeout", result({ response_code: "TIMEOUT" })],
      ["unexpected response code", result({ response_code: "PRIVATE_TEXT" })],
      ["oversized response", result({ data: { messages: [accepted] }, extra: "x".repeat(33_000) }, 200)],
    ]);
    globalThis.fetch = async (target, options) => {
      assert.equal(target, "https://rest.clicksend.com/v3/sms/send");
      assert.equal(options.method, "POST");
      const [{ body, to, custom_string }] = JSON.parse(options.body).messages;
      calls.set(body, (calls.get(body) ?? 0) + 1);
      if (denials.has(body)) {
        const [status, response_code, code] = denials.get(body);
        const data = code ? { messages: [{ status: code, to, custom_string }] } : null;
        return Response.json({ http_code: status, response_code, data }, { status });
      }
      if (ambiguous.has(body)) return ambiguous.get(body)();
      if (body === "explicit refusal") return result(refused)();
      if (body === "bound refusal")
        return result({
          ...refused,
          http_code: "400",
          data: { messages: [{ to, status: "INVALID_RECIPIENT", custom_string }] },
        })();
      return result(
        {
          response_code: "SUCCESS",
          data: { messages: [{ ...accepted, message_id: "ref-" + custom_string, to, custom_string }] },
        },
        200,
      )();
    };
    const rows = async (text) =>
      (
        await q(
          `SELECT s.*, a.status AS outcome FROM lukas_sms s
      JOIN lukas_aktionen a ON a.id=s.action_id WHERE s.text=$1 ORDER BY s.id`,
          [text],
        )
      ).rows;
    const age = (text) =>
      q("UPDATE lukas_sms SET created_at=now()-interval '65 minutes' WHERE text=$1", [text]);
    const assertHeld = async (text) => {
      const first = await send(text);
      await age(text);
      const again = await send(text, "lukas");
      assert.equal(calls.get(text), 1, "unresolved attempt retried after a source change");
      assert.equal(first.status, "uncertain");
      assert.equal(first.ok, false);
      assert.equal(first.reference, undefined);
      assert.equal(again.ok, false);
      const records = await rows(text);
      assert.equal(records.length, 1);
      assert.equal(records[0].outcome, "unklar");
      assert.equal(records[0].nummer, number);
      assert.equal(records[0].status, "uncertain");
      assert.equal(records[0].anbieter_id, null);
      assert.ok(records[0].delivery_notice_id);
    };
    for (const text of ambiguous.keys()) await check("hold " + text, () => assertHeld(text));
    for (const [text, [, code, specific]] of denials) {
      await check("documented refusal " + text, async () => {
        const first = await send(text);
        assert.equal(first.status, specific ?? code);
        assert.equal(first.ok, false);
        assert.equal((await rows(text))[0].outcome, "fehlgeschlagen");
        assert.ok((await rows(text))[0].delivery_notice_id);
        assert.equal((await send(text, "lukas")).wiederholung, true);
        assert.equal(calls.get(text), 1);
      });
    }
    await check("observe the committed reservation before contacting the gateway", async () => {
      await q(`CREATE FUNCTION change_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN UPDATE lukas_sms SET nummer='+49123456782' WHERE id=NEW.id; RETURN NULL; END; $$;
        CREATE TRIGGER change_reservation AFTER INSERT ON lukas_sms
        FOR EACH ROW EXECUTE FUNCTION change_reservation()`);
      try {
        const text = "altered reservation";
        const submission = await send(text).catch(() => null);
        assert.equal(calls.has(text), false);
        assert.ok(!submission?.ok);
        assert.equal((await rows(text)).length, 0);
      } finally {
        await q("DROP TRIGGER change_reservation ON lukas_sms; DROP FUNCTION change_reservation()");
      }
    });
    await check("read back the full acknowledgement after all write triggers run", async () => {
      await q(`CREATE FUNCTION change_after_ack() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.status='SUCCESS' THEN UPDATE lukas_sms SET nummer='+49123456782' WHERE id=NEW.id;
        END IF; RETURN NULL; END; $$;
        CREATE TRIGGER change_after_ack AFTER UPDATE OF status ON lukas_sms
        FOR EACH ROW EXECUTE FUNCTION change_after_ack()`);
      try {
        await assertHeld("transient storage failure");
      } finally {
        await q("DROP TRIGGER change_after_ack ON lukas_sms; DROP FUNCTION change_after_ack()");
      }
    });
    for (const text of ["explicit refusal", "bound refusal"]) {
      await check("keep " + text + " separate from uncertainty", async () => {
        const first = await send(text);
        assert.equal(first.status, "INVALID_RECIPIENT");
        assert.equal(first.ok, false);
        assert.equal((await rows(text))[0].outcome, "fehlgeschlagen");
        assert.equal((await send(text, "lukas")).wiederholung, true);
        assert.equal(calls.get(text), 1);
        await age(text);
        assert.equal((await send(text, "lukas")).status, "INVALID_RECIPIENT");
        assert.equal(calls.get(text), 2);
      });
    }
    await check("keep a valid acceptance and its five-minute window", async () => {
      assert.equal((await send("valid")).status, "SUCCESS");
      assert.equal((await send("valid", "lukas")).wiederholung, true);
      assert.equal(calls.get("valid"), 1);
      assert.equal((await rows("valid"))[0].outcome, "erfolgreich");
    });
    for (const [field, change] of [
      ["recipient", "NEW.nummer := '+49123456782'"],
      ["fingerprint", "NEW.fingerabdruck := 'substituted'"],
      ["source", "NEW.quelle := 'lukas'"],
      ["timestamp", "NEW.created_at := now()-interval '2 hours'"],
    ]) {
      await check("roll back changed " + field + " in an accepted submission", async () => {
        await q(`CREATE FUNCTION change_submission() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.status='SUCCESS' THEN ${change}; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER change_submission BEFORE UPDATE OF status ON lukas_sms
          FOR EACH ROW EXECUTE FUNCTION change_submission()`);
        try {
          const text = "fault " + field;
          await assertHeld(text);
          const [original] = await rows(text);
          assert.equal(original.quelle, "dashboard");
          assert.notEqual(original.fingerabdruck, "substituted");
        } finally {
          await q("DROP TRIGGER change_submission ON lukas_sms; DROP FUNCTION change_submission()");
        }
      });
    }
    await check("an authorized refusal is a failed submission, never a delivery claim", async () => {
      const { executeLukasTool } = await import("../../src/lib/lukas-tools.ts");
      const { istMisserfolg: isFailure } = await import("../../src/lib/tool-result.ts");
      await q("INSERT INTO lukas_conversations (id, title) VALUES (9, 'example')");
      const payload = { an: number, text: "denied via tool" };
      denials.set(payload.text, [400, "INVALID_RECIPIENT"]);
      await executeLukasTool("send_sms", payload, { conversationId: 9, rawUserMessage: "Sende eine SMS." });
      assert.equal(calls.has(payload.text), false);
      const allowed = await q(
        "UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE conversation_id=9 RETURNING id",
      );
      assert.equal(allowed.rowCount, 1);
      const output = await executeLukasTool("send_sms", payload, { conversationId: 9, rawUserMessage: "ja" });
      assert.equal(calls.get(payload.text), 1);
      assert.equal(isFailure(output), true);
      assert.doesNotMatch(output, /zugestellt|delivered|49123456781/i);
      const parsed = JSON.parse(output);
      assert.equal(parsed.status, "failed");
      assert.equal(parsed.code, "INVALID_RECIPIENT");
      assert.equal((await rows(payload.text))[0].delivery_state, null);
    });
  } finally {
    await pool.end();
  }
  if (failures.length) {
    throw Error(
      failures.length +
        "/" +
        total +
        " SMS submission checks failed: " +
        failures.map((message) => message.split(":")[0]).join(", ") +
        ". First cause: " +
        failures[0],
    );
  }
  assert.equal(total, 48);
}
