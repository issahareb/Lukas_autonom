// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createTransport } from "nodemailer";
import { languageOf, texts } from "./texts";

/** How the mail server is reached. */
export function mailServer(address: string) {
  const url = new URL(address);
  if (!/^smtps?:$/.test(url.protocol)) throw Error("LUKAS_CLOUD_SMTP_URL must start with smtp:// or smtps://");
  const local = ["localhost", "127.0.0.1"].includes(url.hostname), secure = url.protocol === "smtps:";
  return {
    host: url.hostname, port: Number(url.port) || (secure ? 465 : 587), secure,
    // A code that crosses the net in the clear is no proof of anything.
    requireTLS: !local, ignoreTLS: local,
    ...(url.username ? { auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } } : {}),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  };
}

/** Sends the sign-in code. The only mail this service ever writes. */
export function codeMail(mail: { smtp: string; from: string }): (to: string, code: string, language: string) => Promise<void> {
  const transport = createTransport(mailServer(mail.smtp));
  return async (to, code, language) => {
    const say = texts(languageOf(language));
    await transport.sendMail({ from: mail.from, to: { name: "", address: to }, subject: say.mailSubject(code), text: say.mail(code), headers: { "Auto-Submitted": "auto-generated" } });
  };
}
