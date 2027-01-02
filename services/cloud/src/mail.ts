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

/** `key`: the same letter, however often it is tried. Resend delivers it once within a day. */
export type Letter = { from?: string; to: string; subject: string; text: string; html?: string; headers?: Record<string, string>; key?: string; receipt?:(id:string)=>void; messageId?:string };
export type MailWay = { from: string; smtp?: string; resend?: string };
/** This one address does not work. Everybody else can still get their letter. */
export class Undeliverable extends Error {}

/** Some hosts close the mail ports. Resend takes letters over HTTPS as well. */
export function letterMail(mail: MailWay, request: typeof fetch = fetch): (letter: Letter) => Promise<void> {
  if (mail.resend) return async ({ key, receipt,messageId:_, from = mail.from, ...letter }) => {
    const response = await request("https://api.resend.com/emails", { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + mail.resend, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: JSON.stringify({ from, ...letter }) });
    if(response.ok && receipt){
      const data=await response.json() as {id?:string};
      if(typeof data.id!=="string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(data.id)) throw Error("Missing mail acknowledgement");
      receipt(data.id);return;
    }
    await response.body?.cancel();
    if (response.ok) return;
    throw response.status === 422 ? new Undeliverable("Resend refused the letter") : Error("Resend answered " + response.status);
  };
  const transport = createTransport({ ...mailServer(mail.smtp!), pool: true, maxConnections: 1 });
  return async ({ to, key: _,receipt, from = mail.from, ...letter }) => {
    try {
      const result=await transport.sendMail({ ...letter, from, to: { name: "", address: to } });
      if(receipt){
        if(!result.messageId || result.messageId!==letter.messageId || result.accepted?.length!==1 ||
          String(result.accepted[0])!==to || result.rejected?.length) throw Error("Incomplete SMTP acknowledgement");
        receipt(result.messageId);
      }
    }
    // "550 no such user" is about this address, everything else about the way there.
    catch (error) { throw Number((error as { responseCode?: number }).responseCode) >= 500 && (error as { command?: string }).command === "RCPT TO" ? new Undeliverable("The mail server refused the address") : error; }
  };
}

/** Sends the sign-in code. */
export function codeMail(mail: MailWay): (to: string, code: string, language: string) => Promise<void> {
  const send = letterMail(mail);
  return (to, code, language) => {
    const say = texts(languageOf(language));
    return send({ to, subject: say.mailSubject(code), text: say.mail(code), headers: { "Auto-Submitted": "auto-generated" } });
  };
}
