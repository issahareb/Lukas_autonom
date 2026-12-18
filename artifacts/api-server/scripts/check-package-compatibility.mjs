// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the installed parser and MIME libraries. A stream transport only
// builds a Buffer. No DNS, SMTP, mailbox, credentials or message delivery.
import assert from "node:assert/strict";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { fileProblem } from "@workspace/lukas-core/agent/file-validation";

const csv = '\uFEFFname,city,notes\r\n"Jörg, Jr.",Köln,"A ""quote""\r\nnext line"\r\n';
assert.equal(fileProblem("table.csv", csv), undefined);
assert.equal(fileProblem("table.tsv", 'A\tB\n"first\tvalue"\t2\n'), undefined);
assert.equal(fileProblem("empty.csv", "\r\n"), "Missing table rows");
for (const [file, text] of [
  ["extra.csv", "A,B\nprivate,2,3\n"],
  ["missing.tsv", "A\tB\nprivate\n"],
  ["unbalanced.csv", 'A,B\n"private,2\n'],
]) {
  const problem = fileProblem(file, text);
  assert.match(problem, /inconsistent field count/);
  assert.doesNotMatch(problem, /private/);
}

const transport = nodemailer.createTransport({
  streamTransport: true, buffer: true, newline: "windows",
  disableFileAccess: true, disableUrlAccess: true,
});
try {
  const subject = "Grüße aus Köln · Łukasz";
  const { message } = await transport.sendMail({
    from: "sender@example.invalid", to: "reader@example.invalid", subject,
    text: "Überblick\nSecond line",
    attachments: [{ filename: "Übersicht.csv", content: Buffer.from(csv), contentType: "text/csv" }],
  });
  assert(Buffer.isBuffer(message));
  const parsed = await simpleParser(message);
  assert.equal(parsed.subject, subject);
  assert.equal(parsed.text.trim().replaceAll("\r\n", "\n"), "Überblick\nSecond line");
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].filename, "Übersicht.csv");
  assert.deepEqual(parsed.attachments[0].content, Buffer.from(csv));
} finally {
  transport.close();
}
console.log("PASS delimited text validation and in-memory MIME round trip");
