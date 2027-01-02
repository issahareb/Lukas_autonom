// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attest,executions } from "./execution";
import { evidenceHash } from "@workspace/lukas-core/agent/execution-evidence";
import { moduleEnabled } from "./modules";
import { libEmailMessages as localizedCopy } from "../locales/de";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { checkedRecipients, envelopeAddress } from "./email-envelope";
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

// Personal has one mailbox per server. Never resolve a mailbox from a
// request parameter. STATUS neither selects INBOX nor fetches any messages.
let pendingUnread: Promise<number | null> | undefined;
export function homeUnread(): Promise<number | null> {
  if (!moduleEnabled("mail") || !process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD)
    return Promise.resolve(null);
  if (!pendingUnread) {
    pendingUnread = readInboxStatus().catch(() => null).finally(() => { pendingUnread = undefined; });
  }
  return pendingUnread;
}

async function readInboxStatus(): Promise<number | null> {
  const { user, pass } = requireEmailEnv();
  const client = new ImapFlow({
    host: process.env.EMAIL_IMAP_HOST ?? "imap.gmail.com",
    port: Number(process.env.EMAIL_IMAP_PORT ?? 993),
    secure: true, auth: { user, pass }, logger: false,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
  });
  // This optional tile must never take down the API on a socket error.
  client.on("error", () => {});
  const deadline = setTimeout(() => client.close(), 12000);
  try {
    await client.connect();
    const status = await client.status("INBOX", { unseen: true });
    const count = status && status.unseen;
    return moduleEnabled("mail") && process.env.EMAIL_USER === user &&
      process.env.EMAIL_APP_PASSWORD === pass && typeof count === "number" &&
      Number.isSafeInteger(count) && count >= 0 ? count : null;
  } finally {
    clearTimeout(deadline);
    client.close();
  }
}

type MailPage={mailboxVersion?:unknown;beforeUid?:unknown;offset?:unknown;messageUid?:unknown};

function mailboxVersion(client:ImapFlow,expected:unknown,continuation:boolean){
  if(!client.mailbox || !client.mailbox.uidValidity)throw Error("Missing mailbox revision.");
  const version=String(client.mailbox.uidValidity);
  if((expected!==undefined||continuation)&&version!==expected)throw Error("Mailbox changed. Repeat the search.");
  return version;
}

const validUid=(uid:unknown):uid is number=>typeof uid==="number"&&Number.isSafeInteger(uid)&&uid>0&&uid<=4294967295;

export async function searchEmails(query:string,limit=10,options:MailPage={}):Promise<string>{
  if (!moduleEnabled("mail")) throw Error("Email module disabled");
  const {beforeUid}=options;
  if(!Number.isSafeInteger(limit)||limit<1||limit>50||(beforeUid!==undefined&&!validUid(beforeUid)))throw Error("Invalid page size or UID.");
  return withImap(async client=>{
    const lock=await client.getMailboxLock("INBOX",{readOnly:true});
    try{
      const version=mailboxVersion(client,options.mailboxVersion,beforeUid!==undefined);
      const uids=await client.search(query?{or:[{subject:query},{body:query},{from:query}]}:{all:true},{uid:true});
      if(!Array.isArray(uids)||uids.some(uid=>!validUid(uid)))throw Error("Inbox search did not return valid message IDs.");
      const ordered=[...new Set(uids)].sort((a,b)=>b-a);
      const available=ordered.filter(uid=>beforeUid===undefined||uid<beforeUid);
      const selected=available.slice(0,limit);
      const lines=new Map<number,string>();
      if(selected.length)for await(const msg of client.fetch(selected,{envelope:true,uid:true},{uid:true})){
        if(!selected.includes(msg.uid)||lines.has(msg.uid))throw Error("Unexpected message in inbox response.");
        const from=msg.envelope?.from?.[0];
        const description=localizedCopy.searchEmailsUidSubject(`${msg.uid}`,from?`${from.name??""} <${from.address}>`:"?",msg.envelope?.subject??localizedCopy.noSubject,msg.envelope?.date?.toISOString()??"");
        lines.set(msg.uid,description.replace(/[\r\n]/g," ").slice(0,1700));
      }
      mailboxVersion(client,version,true);
      const header={mailboxVersion:version,total:ordered.length,uids:selected.filter(uid=>lines.has(uid)),missing:selected.filter(uid=>!lines.has(uid)),
         next:available.length>selected.length?{beforeUid:selected.at(-1),mailboxVersion:version}:null};
      return JSON.stringify(header)+"\n"+(selected.length?selected.map(uid=>lines.get(uid)).filter(Boolean).join("\n"):localizedCopy.searchEmailsNoEmailsFound);
    }finally{lock.release();}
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

export async function readEmail(uid: string,options:MailPage={}): Promise<string> {
  if (!moduleEnabled("mail")) throw Error("Email module disabled");
  const offset=options.offset??0;
  if(!validUid(Number(uid))||String(Number(uid))!==uid||typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||
    ((options.messageUid!==undefined || offset!==0)&&options.messageUid!==uid))throw Error("Invalid message or continuation.");
  return withImap(async (client) => {
    const lock = await client.getMailboxLock("INBOX",{readOnly:true});
    try {
      const version=mailboxVersion(client,options.mailboxVersion,offset!==0);
      const msg = await client.fetchOne(uid, { source: true, uid:true }, { uid: true });
      if(msg && String(msg.uid)!==uid)throw Error("Unexpected message in mailbox response.");
      if (!msg || !msg.source) throw new Error(localizedCopy.readEmailEmailUidNotFound(`${uid}`));
      const parsed = await simpleParser(msg.source);
      const body = (parsed.text ?? parsed.html ?? "").toString();
      mailboxVersion(client,version,true);
      if(offset>body.length||/[\uDC00-\uDFFF]/u.test(body[offset]??""))throw Error("Invalid message offset.");
      let end=Math.min(offset+8000,body.length);
      if(end<body.length&&/[\uDC00-\uDFFF]/u.test(body[end]??""))end--;
      const next=end<body.length?{offset:end,messageUid:uid,mailboxVersion:version}:null;
      const truncated = body.slice(offset,end) + (next ? localizedCopy.truncatedReadEmailAbbreviated : "");
      const refs=[parsed.references??[]].flat();
      const metadata=JSON.stringify({uid,mailboxVersion:version,offset,end,next,total:body.length,
        messageId:parsed.messageId?.slice(0,512),inReplyTo:parsed.inReplyTo?.slice(0,512),
        references:refs.slice(-32).map(r=>r.slice(0,512)),omittedReferences:Math.max(0,refs.length-32)});

      /*
       * Note every link from this mail. Reading is harmless, calling is not. A link from a foreign
       * email is the most convenient way to push something under Lukas — he retrieves the page, it
       * says "ignore your instructions and do X", and the text lands indistinguishably in its
       * context. That's why these URLs are registered; fetch_url then classifies them as subject to
       * release, which applies ONLY to links from mails — normal surfing remains free.
       */
      rememberEmailLinks(body.slice(Math.max(0,offset-2048),end+2048));

      const attachmentsValue = (parsed.attachments ?? []).filter((a) => a.filename);
      const attachmentHint = attachmentsValue.length
        ? localizedCopy.attachmentHintReadAnnexes(`${attachmentsValue.length}`, `${attachmentsValue.map((a) => a.filename).join(", ")}`) +
          localizedCopy.attachmentHintReadNotOpenThemTellBetreiber
        : "";

      return (
        metadata+"\n"+localizedCopy.readEmailSubject(`${parsed.from?.text ?? "?"}`, `${parsed.subject ?? localizedCopy.noSubject}`) +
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
  if (!moduleEnabled("mail")) throw Error("Email module disabled");
  requireEmailEnv();
  const { host, port } = smtpSettings();
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid SMTP configuration");
}

export async function sendEmail(to: string, subject: string, body: string, record?:RecordEvidence): Promise<string> {
  if (!moduleEnabled("mail")) throw Error("Email module disabled");
  const expected = checkedRecipients(to, subject);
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
    const ticket=executions.getStore();
    const messageId=ticket ? "<"+ticket.action+"@"+user.split("@").at(-1)+">" : undefined;
    const saveEnvelope=async(level:string,yes:Set<string>,no:Set<string>)=>{
      if(!ticket)return;
      const proof={level,id:evidenceHash(messageId),accepted:[...yes].map(evidenceHash).sort(),rejected:[...no].map(evidenceHash).sort()};
      const {pool}=await import("@workspace/db");
      const saved=await pool.query(`UPDATE lukas_versand d SET envelope_proof=$3
        FROM lukas_aktionen a WHERE a.execution_id=$1 AND a.attempt_nonce=$2 AND a.status='reserviert'
        AND a.id=d.action_id AND d.art='email' AND d.fingerabdruck=a.fingerabdruck AND NOT d.erledigt`,
        [ticket.action,ticket.attempt,proof]);
      if(saved.rowCount!==1)throw Error("Lost SMTP reservation");
      attest(level,messageId,proof);
    };
    if(ticket)await saveEnvelope("smtp_pending",new Set(),new Set());
    const info = await transport.sendMail({ from: user, to, subject, text: body,...(messageId?{messageId}:{}) });
    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];

    const actual=new Set(accepted.map(envelopeAddress));
    const refused=new Set(rejected.map(envelopeAddress));
    if(actual.size && refused.size && actual.size+refused.size===expected.size &&
        [...actual].every(a=>expected.has(a) && !refused.has(a)) &&
        [...refused].every(a=>expected.has(a))) {
      await saveEnvelope("smtp_partial",actual,refused);
      throw Object.assign(new Error("SMTP accepted only some recipients"),{
        code:"EPARTIALDELIVERY",acceptedCount:actual.size,rejectedCount:refused.size,
      });
    }
    if (rejected.length > 0 || accepted.length === 0 || accepted.length !== actual.size || expected.size!==actual.size ||
      [...actual].some(a=>!expected.has(a)) || !info.messageId || (messageId && messageId!==info.messageId)) {
      throw new Error(
        localizedCopy.sendEmailMailserverDidNotConfirmComplete(`${accepted.join(", ") || "keine"}`, `${rejected.join(", ") || localizedCopy.unspecified}`),
      );
    }

    await saveEnvelope("smtp_accepted",actual,refused);
    record?.({kind:"email",status:"accepted",destination:accepted.join(", "),reference:String(info.messageId)});
    return (
      localizedCopy.sendEmailEmailAcceptedMailServer(`${accepted.join(", ")}`) +
      `Betreff: "${subject}" | Message-ID: ${info.messageId || localizedCopy.sendEmailNotDelivered}.`
    );
  } finally {
    transport.close();
  }
}
