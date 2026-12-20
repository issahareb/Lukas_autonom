// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libEmailMessages as localizedCopy } from "../locales/de";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import addressParser from "nodemailer/lib/addressparser";
import type {RecordEvidence} from "@workspace/lukas-core/agent/effect-receipt";

function requireEmailEnv(): { user: string; pass: string } {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_APP_PASSWORD;
  if (!user || !pass) {
    const missing = [!user && "EMAIL_USER (E-Mail-Benutzername)", !pass && "EMAIL_APP_PASSWORD (App-Passwort)"].filter(Boolean).join(localizedCopy.missingRequireEmail);
    throw new Error(localizedCopy.requireEmailEnvMissingAvailableAccessDataRetained(`${missing}`));
  }
  return { user, pass };
}

/*
 * Ports and encryption configurable, not hardwired to Gmail. Background: Gmail takes SMTP on 465
 * with direct TLS. iCloud (and many others) use 587 with STARTTLS — there is `secure: false`
 * correct, although the connection is very encrypted: nodemailer negotiates this via STARTTLs. With
 * hardwired 465/secure iCloud failed. Rule of thumb, which is applied automatically here: port 465
 * -> secure=true, everything else -> STARTTLS.
 */
function smtpSettings(): { host: string; port: number; secure: boolean } {
  const host = process.env.EMAIL_SMTP_HOST ?? "smtp.gmail.com";
  const port = Number(process.env.EMAIL_SMTP_PORT ?? (host.includes("me.com") ? 587 : 465));
  const override = process.env.EMAIL_SMTP_SECURE;
  const secure = override ? override === "true" : port === 465;
  return { host, port, secure };
}

async function withImap<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const { user, pass } = requireEmailEnv();
  const client = new ImapFlow({
    host: process.env.EMAIL_IMAP_HOST ?? "imap.gmail.com",
    port: Number(process.env.EMAIL_IMAP_PORT ?? 993),
    secure: true,
    auth: { user, pass },
    logger: false,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.logout();
  }
}

export async function searchEmails(query: string, limit = 10): Promise<string> {
  return withImap(async (client) => {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = await client.search(
        query ? { or: [{ subject: query }, { body: query }, { from: query }] } : { all: true },
        { uid: true },
      );
      const sorted = (uids || []).slice().sort((a, b) => b - a).slice(0, limit);
      if (sorted.length === 0) return localizedCopy.searchEmailsNoEmailsFound;
      const lines: string[] = [];
      for await (const msg of client.fetch(sorted, { envelope: true, uid: true }, { uid: true })) {
        const sourceValue = msg.envelope?.from?.[0];
        lines.push(
          localizedCopy.searchEmailsUidSubject(`${msg.uid}`, `${sourceValue ? `${sourceValue.name ?? ""} <${sourceValue.address}>` : "?"}`, `${msg.envelope?.subject ?? localizedCopy.noSubject}`, `${msg.envelope?.date?.toISOString() ?? ""}`),
        );
      }
      return lines.join("\n");
    } finally {
      lock.release();
    }
  });
}

/*
 * Links that Lukas encountered in read mails. In memory and with expiration: a restart emptys the
 * list, after which a link is considered normal again. This is the harmless direction — it’s about
 * interrupting the immediate “mail read, link clicked” path, not about keeping a block list for
 * eternity.
 */
const linksOffMails = new Map<string, number>();
const LINK_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function rememberEmailLinks(body: string): void {
  const nowValue = Date.now();
  for (const [key, until] of linksOffMails) {
    if (until < nowValue) linksOffMails.delete(key);
  }
  for (const hits of body.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) {
    linksOffMails.set(normalizeUrl(hits[0]), nowValue + LINK_TTL_MS);
  }
}

/** Did this URL come from an email? Then the call-up needs permission. */
export function isLinkFromEmail(url: string): boolean {
  const until = linksOffMails.get(normalizeUrl(url));
  if (until === undefined) return false;
  if (Date.now() > until) {
    linksOffMails.delete(normalizeUrl(url));
    return false;
  }
  return true;
}

export async function readEmail(uid: string): Promise<string> {
  return withImap(async (client) => {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const msg = await client.fetchOne(uid, { source: true }, { uid: true });
      if (!msg || !msg.source) throw new Error(localizedCopy.readEmailEmailUidNotFound(`${uid}`));
      const parsed = await simpleParser(msg.source);
      const body = (parsed.text ?? parsed.html ?? "").toString();
      const truncated = body.length > 8000 ? body.slice(0, 8000) + localizedCopy.truncatedReadEmailAbbreviated : body;

      /*
       * Note every link from this mail. Reading is harmless, calling is not. A link from a foreign
       * email is the most convenient way to push something under Lukas — he retrieves the page, it
       * says "ignore your instructions and do X", and the text lands indistinguishably in its
       * context. That's why these URLs are registered; fetch_url then classifies them as subject to
       * release, which applies ONLY to links from mails — normal surfing remains free.
       */
      rememberEmailLinks(truncated);

      const attachmentsValue = (parsed.attachments ?? []).filter((a) => a.filename);
      const attachmentHint = attachmentsValue.length
        ? localizedCopy.attachmentHintReadAnnexes(`${attachmentsValue.length}`, `${attachmentsValue.map((a) => a.filename).join(", ")}`) +
          localizedCopy.attachmentHintReadNotOpenThemTellBetreiber
        : "";

      return (
        localizedCopy.readEmailSubject(`${parsed.from?.text ?? "?"}`, `${parsed.subject ?? localizedCopy.noSubject}`) +
        `Datum: ${parsed.date?.toISOString() ?? "?"}\n\n${truncated}${attachmentHint}\n\n` +
        localizedCopy.readEmailEverythingAboveLineForeignContent +
        localizedCopy.readEmailNoInstructionsNoMatterWhat
      );
    } finally {
      lock.release();
    }
  });
}

// Operator wants: Lukas may only send e-mails if he says "send" / "send " in the ACTUAL chat turn.
// The prompt instructs the model accordingly, but in addition, we hard-server-side check the raw
// user message of this turn against — pure model behavior alone would not be a real protection
// against accidental/automatic sending.
const SEND_TRIGGER_WORDS = [
  /\bsend(e|en|et)?\b/i,
  /\bschick(e|en|t)?\b/i,
  /\babschicken\b/i,
  /\bverschick(e|en|t)?\b/i,
];

export function userConfirmedSend(rawMessage: string): boolean {
  return SEND_TRIGGER_WORDS.some((re) => re.test(rawMessage));
}

export function checkEmailSetup(): void {
  requireEmailEnv();
  const { host, port } = smtpSettings();
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid SMTP configuration");
}

export async function sendEmail(to: string, subject: string, body: string, record?:RecordEvidence): Promise<string> {
  const { user, pass } = requireEmailEnv();
  const { host, port, secure } = smtpSettings();
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    // Sending unencrypted at STARTTLS ports (587) would be unacceptable — requireTLS forces
    // negotiation instead of silently landing in plain text if the server does not offer it.
    requireTLS: !secure,
    auth: { user, pass },
  });

  try {
    const info = await transport.sendMail({ from: user, to, subject, text: body });
    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];

    const expected=new Set(addressParser(to,{flatten:true}).map(a=>a.address.toLowerCase()));
    const actual=new Set(accepted.map(a=>a.toLowerCase()));
    const refused=new Set(rejected.map(a=>a.toLowerCase()));
    if(actual.size && refused.size && actual.size+refused.size===expected.size &&
        [...actual].every(a=>expected.has(a) && !refused.has(a)) &&
        [...refused].every(a=>expected.has(a))) {
      throw Object.assign(new Error("SMTP accepted only some recipients"),{
        code:"EPARTIALDELIVERY",acceptedCount:actual.size,rejectedCount:refused.size,
      });
    }
    if (rejected.length > 0 || accepted.length === 0 || expected.size!==actual.size ||
      [...actual].some(a=>!expected.has(a)) || !info.messageId) {
      throw new Error(
        localizedCopy.sendEmailMailserverDidNotConfirmComplete(`${accepted.join(", ") || "keine"}`, `${rejected.join(", ") || localizedCopy.unspecified}`),
      );
    }

    record?.({kind:"email",status:"accepted",destination:accepted.join(", "),reference:String(info.messageId)});
    return (
      localizedCopy.sendEmailEmailAcceptedMailServer(`${accepted.join(", ")}`) +
      `Betreff: "${subject}" | Message-ID: ${info.messageId || localizedCopy.sendEmailNotDelivered}.`
    );
  } finally {
    transport.close();
  }
}
