// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createTransport } from "nodemailer";
import { languageOf, texts } from "./texts";

/** Sends the sign-in code. The only mail this service ever writes. */
export function codeMail(mail: { smtp: string; from: string }): (to: string, code: string, language: string) => Promise<void> {
  const url = new URL(mail.smtp);
  if (!/^smtps?:$/.test(url.protocol)) throw Error("LUKAS_CLOUD_SMTP_URL must start with smtp:// or smtps://");
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  const transport = createTransport({
    host: url.hostname, port: Number(url.port) || (url.protocol === "smtps:" ? 465 : 587), secure: url.protocol === "smtps:",
    // A code that crosses the net in the clear is no proof of anything.
    requireTLS: !local, ...(local ? { ignoreTLS: true } : {}),
    ...(url.username ? { auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } } : {}),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  });
  return async (to, code, language) => {
    const say = texts(languageOf(language));
    await transport.sendMail({ from: mail.from, to: { name: "", address: to }, subject: say.mailSubject(code), text: say.mail(code), headers: { "Auto-Submitted": "auto-generated" } });
  };
}
