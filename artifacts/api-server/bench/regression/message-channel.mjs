// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (!process.argv[2]) {
  await withPostgres(async (_db, url) =>
    console.log(
      runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"])
        .trim()
        .split("\n")
        .at(-1),
    ),
  );
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    CLICKSEND_USERNAME: "mock",
    CLICKSEND_API_KEY: "mock",
    EMAIL_USER: "agency@example.invalid",
    EMAIL_SMTP_HOST: "fake.invalid",
    EMAIL_APP_PASSWORD: "fixture",
  });
  const { pool } = await import("@workspace/db");
  const { sendeSms: sms } = await import("../../src/lib/sms.ts");
  const { executeLukasTool: dispatch } = await import("../../src/lib/lukas-tools.ts");
  const { createReceiptBook } = await import("@workspace/lukas-core/agent/effect-receipt");
  const { unsupportedClaims } = await import("../../src/lib/action-receipts.ts");
  const { klaereAktion: review } = await import("../../src/lib/action-ledger.ts");
  const sends = [];
  const ok = (to, id) =>
    Response.json({ response_code: "SUCCESS", data: { messages: [{ status: "SUCCESS", message_id: id, to }] } });
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://rest.clicksend.com/v3/sms/send");
    const [{ to, body }] = JSON.parse(init.body).messages;
    sends.push(body);
    if (body === "invalid")
      return Response.json({ data: { messages: [{ status: "UNSUCCESSFUL", message_id: "bogus" }] } });
    if (body === "wrong") return ok("+49123456782", "bad");
    if (body === "empty") return Response.json({ response_code: "SUCCESS" });
    if (body === "lost") throw Error("socket disconnected");
    if (body === "timeout") return new Response(null, { status: 504 });
    if (body === "refused") return Response.json({ response_code: "INVALID_RECIPIENT" }, { status: 400 });
    return ok(to, "m-" + sends.length);
  };
  const makeBook = () => createReceiptBook({ task: "conversation:1", actor: "owner" });
  const phone = "+49123456781";
  const send = (text) => sms({ an: phone, text, quelle: "dashboard" });
  try {
    await pool.query("INSERT INTO lukas_conversations(id,title) VALUES(1,'messages')");
    const replies = await Promise.all(Array.from({ length: 8 }, () => send("same")));
    assert.equal(sends.length, 1, "Only one concurrent SMS may go to the gateway");
    assert.equal(replies.filter((x) => x.ok && !x.wiederholung).length, 1);
    assert.ok(!(await send("refused")).ok);
    assert.ok(!(await send("refused")).ok, "A duplicate of a rejected SMS is never successful");
    for (const text of ["invalid", "wrong", "empty", "lost", "timeout"]) {
      const result = await send(text);
      assert.equal(result.ok, false, text);
      assert.equal(result.status, "uncertain", text);
      await pool.query("UPDATE lukas_sms SET created_at=now()-interval '1 hour' WHERE text=$1", [text]);
      await sms({ an: "+49 123456781", text, quelle: "lukas" });
      assert.equal(sends.filter((x) => x === text).length, 1, "No repeat across sources or expired windows");
    }
    const holds = await pool.query("SELECT a.id, s.id AS sms FROM lukas_aktionen a JOIN lukas_sms s ON s.action_id=a.id WHERE a.werkzeug='send_sms' AND a.status='unklar'");
    assert.equal(holds.rowCount, 5);
    for (const row of holds.rows) assert.ok(await review(row.id, row.sms));
    const book = makeBook();
    const run = async (name, input) => {
      const ctx = { conversationId: 1, receiptBook: book };
      const count = book.current().length;
      await dispatch(name, input, ctx);
      assert.equal(book.current().length, count, "No receipt before approval");
      await pool.query("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE status='pending'");
      return await dispatch(name, input, ctx);
    };
    await run("send_sms", { an: phone, text: "another message" });
    assert.equal(book.current().length, 1);
    assert.equal(book.current()[0].kind, "sms");
    assert.equal(book.current()[0].destination, phone);
    assert.deepEqual(unsupportedClaims("I sent the SMS.", [], book), []);
    assert.ok(unsupportedClaims("The SMS was delivered.", [], book).length);
    assert.deepEqual(unsupportedClaims("ClickSend accepted the SMS.", [], book), []);
    assert.deepEqual(unsupportedClaims("ClickSend hat die SMS an " + phone + " angenommen.", [], book), []);
    for (const claim of [
      "Die SMS ist beim Kunden angekommen.",
      "ClickSend hat die SMS angenommen. Sie wurde zugestellt.",
      "I sent the SMS. The recipient read it.",
      "Der Kunde hat die SMS gelesen.",
    ]) assert.ok(unsupportedClaims(claim, [], book).length, claim);
    assert.equal(sends.filter((value) => value === "another message").length, 1);
    nodemailer.createTransport = () => ({
      async sendMail({ to, subject }) {
        if (subject === "partial")
          return { accepted: ["a@example.invalid"], rejected: ["b@example.invalid"], messageId: "partial-id" };
        return {
          accepted: [subject === "wrong" ? "other@example.invalid" : to],
          rejected: [],
          messageId: "mock-id",
        };
      },
      close() {},
    });
    await run("email_send", { to: "target@example.invalid", subject: "proof", body: "Draft" });
    assert.equal(book.current().length, 2);
    assert.deepEqual(unsupportedClaims("I sent the email to target@example.invalid.", [], book), []);
    await run("email_send", { to: "a@example.invalid", subject: "wrong", body: "Draft" });
    assert.equal(book.current().length, 2);
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM lukas_aktionen WHERE werkzeug='email_send' AND status='unklar'",
        )
      ).rows[0].n,
      1,
    );
    await run("email_send", { to: "target@example.invalid", subject: "Build fehlgeschlagen", body: "Draft" });
    assert.equal(
      (await pool.query("SELECT status FROM lukas_aktionen WHERE werkzeug='email_send' ORDER BY id DESC LIMIT 1"))
        .rows[0].status,
      "erfolgreich",
      "The subject cannot decide whether SMTP accepted a message",
    );
    const partial = JSON.parse(
      await run("email_send", { to: "a@example.invalid,b@example.invalid", subject: "partial", body: "Draft" }),
    );
    assert.equal(partial.status, "uncertain");
    assert.equal(partial.state, "partial");
    assert.equal(partial.acceptedCount, 1);
    assert.equal(partial.rejectedCount, 1);
    assert.ok(unsupportedClaims("The email was sent to b@example.invalid.", [], book).length);
    await pool.query(
      "INSERT INTO lukas_telefon_nummern(nummer,name,stufe) VALUES('49123456781','Fixture','gesperrt')",
    );
    const before = sends.length;
    await send("must not leave").catch(() => {});
    assert.equal(sends.length, before, "Phone-book blocks apply to canonical numbers");
    console.log(
      "PASS concurrent, refused, lost, misaddressed and malformed SMS, persisted holds, SMTP recipient mismatch, native receipts",
    );
  } finally {
    await pool.end();
  }
}
