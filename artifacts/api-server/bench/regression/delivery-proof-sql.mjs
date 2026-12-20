// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
import nodemailer from "nodemailer";
if (!process.argv[2]) {
  await withPostgres(async (db, url) => {
    const run = (phase) => runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), phase]);
    await db.query("CREATE TABLE fixture_outbox(id serial,subject text)");
    await db.query("INSERT INTO lukas_conversations(id,title) VALUES(1,'delivery')");
    await db.query(
      "CREATE FUNCTION fail_close() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture lost close'; END $$",
    );
    await db.query(
      "CREATE TRIGGER lose BEFORE UPDATE ON lukas_aktionen FOR EACH ROW WHEN (NEW.status <> 'reserviert') EXECUTE FUNCTION fail_close()",
    );
    run("send");
    await db.query("DROP TRIGGER lose ON lukas_aktionen");
    assert.equal((await db.query("SELECT * FROM lukas_aktionen WHERE status='reserviert'")).rowCount, 2);
    // A previous or misattributed acceptance cannot close another attempt.
    await db.query("UPDATE lukas_versand SET action_id=NULL WHERE ergebnis LIKE '%second%'");
    run("recover");
    run("recover");
    const rows = (await db.query("SELECT status,ergebnis FROM lukas_aktionen ORDER BY id")).rows;
    assert.deepEqual(
      rows.map((row) => row.status),
      ["erfolgreich", "unklar"],
    );
    assert.match(rows[0].ergebnis, /akzeptiert.*first/);
    assert.equal((await db.query("SELECT * FROM lukas_meldungen")).rowCount, 1);
    assert.equal((await db.query("SELECT * FROM fixture_outbox")).rowCount, 2);
    console.log(
      "PASS recover only the exact persisted SMTP acceptance after interrupted ledger close, no repeat or delivery claim",
    );
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    EMAIL_APP_PASSWORD: "fixture",
    EMAIL_USER: "agency@example.invalid",
    EMAIL_SMTP_HOST: "fake.invalid",
  });
  const { pool } = await import("@workspace/db");
  nodemailer.createTransport = () => ({
    async sendMail({ to, subject }) {
      await pool.query("INSERT INTO fixture_outbox(subject) VALUES ($1)", [subject]);
      return { accepted: [to], rejected: [], messageId: "mock-" + subject };
    },
    close() {},
  });
  const { executeLukasTool: dispatch } = await import("../../src/lib/lukas-tools.ts");
  const { markiereVerwaisteAktionen: recover } = await import("../../src/lib/action-ledger.ts");
  try {
    if (process.argv[2] === "send") {
      const { createReceiptBook } = await import("@workspace/lukas-core/agent/effect-receipt");
      const receiptBook = createReceiptBook({ task: "matching", actor: "owner" });
      for (const subject of ["first", "second"]) {
        const input = { subject, to: "recipient@example.invalid", body: "Draft" };
        await dispatch("email_send", input, { conversationId: 1 });
        await pool.query("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE status='pending'");
        const raw = await dispatch("email_send", input, { conversationId: 1, receiptBook });
        assert.equal(JSON.parse(raw).status, "uncertain");
        assert.equal(receiptBook.current().length, 0, "No turn receipt on interrupted ledger close");
      }
    } else await recover();
  } finally {
    await pool.end();
  }
}
