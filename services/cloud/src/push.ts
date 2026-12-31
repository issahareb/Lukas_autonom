// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Notifications that arrive at once. Apple takes them only from whoever holds the key of the app, so
 * this service sends them for its own accounts and for every Lukas that runs somewhere else.
 *
 * Only fixed kinds and opaque references are relayed, for example "a decision waits", "an answer is there". The words come
 * from this file. No server can put a text on somebody's lock screen, and none has to send one here.
 *
 * A phone registers its address at Apple and gets a ticket. Whoever has the ticket may ring this one
 * phone, nothing else. Only its digest is kept.
 */
import { createHash, randomBytes } from "node:crypto";
import { connect, type ClientHttp2Session } from "node:http2";
import { importPKCS8, SignJWT } from "jose";
import { logger } from "@workspace/lukas-core/logger";
import type pg from "pg";
import { positiveId } from "../../../artifacts/api-server/src/lib/attachment-content";
import type { Config } from "./config";
import { Refused } from "./identity";
import { languageOf, type Language } from "./texts";

export const PUSH_KINDS = {
  decision: { de: "Etwas wartet auf deine Entscheidung.", en: "Something is waiting for your decision." },
  news: { de: "Es gibt Neues für dich.", en: "There is news for you." },
  answer: { de: "Ich habe dir geantwortet.", en: "I have answered you." },
  job: { de: "Ein Auftrag ist fertig.", en: "A job is done." },
} as const;
const topics = {
  call: ["Anruf", "Phone call"], mail: ["E-Mail senden", "Send email"], sms: ["SMS senden", "Send SMS"],
  browser: ["Browseraktion", "Browser action"], wallet: ["Wallet", "Wallet"], command: ["Befehl ausführen", "Run command"],
  agent: ["Unteragent erstellen", "Create subagent"], skill: ["Skill entwerfen", "Draft skill"],
  plan: ["Aufgabe planen", "Schedule task"], knowledge: ["Wissen speichern", "Save knowledge"],
  connector: ["Verbundener Dienst", "Connected service"], other: ["Aktion prüfen", "Review action"],
} as const;
function decisionNotice(value: unknown, language: Language) {
  if (typeof value !== "string" || value.length > 68) return;
  const match = /^([a-z]+)\.([1-9]\d{0,9})\.[A-Za-z0-9_-]{43}$/.exec(value);
  if (!match || !Object.hasOwn(topics, match[1]!) || !positiveId(match[2]!)) return;
  const de = languageOf(language) === "de";
  const action = topics[match[1] as keyof typeof topics][de ? 0 : 1];
  return { reference: value, text: (de ? "Freigabe #" : "Approval #") + match[2] + " · " + action };
}
export type PushKind = keyof typeof PUSH_KINDS;
export type AppleAnswer = { status: number; reason?: string };
/** One notification on its way to Apple. */
export type PushSender = (token: string, headers: Record<string, string>, body: string) => Promise<AppleAnswer>;
type Device = { token: string; language: Language };

const HOUR = 3_600_000, PER_HOUR = 60;
const digest = (ticket: string) => createHash("sha256").update(ticket).digest("hex");
const isTicket = (value: unknown): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value);

/** Apple speaks only HTTP/2 here and wants one connection for everything. */
export function applePush(address = "https://api.push.apple.com"): PushSender & { close(): void } {
  let line: ClientHttp2Session | undefined;
  const open = () => {
    if (line && !line.closed && !line.destroyed) return line;
    const fresh = line = connect(address);
    const gone = () => { if (line === fresh) line = undefined; };
    fresh.on("error", gone).on("close", gone).on("goaway", gone);
    // A connection that only waits must not keep the process alive.
    fresh.unref();
    return fresh;
  };
  const send: PushSender = (token, headers, body) => new Promise((done, fail) => {
    const stream = open().request({ ":method": "POST", ":path": "/3/device/" + token, "content-type": "application/json", ...headers });
    let status = 0, text = "";
    stream.setEncoding("utf8").setTimeout(10_000, () => { stream.close(); fail(Error("Apple did not answer in time")); });
    stream.on("response", (answer) => { status = Number(answer[":status"]); }).on("data", (part: string) => { if (text.length < 2_000) text += part; }).on("error", fail)
      .on("end", () => { let reason: unknown; try { reason = JSON.parse(text).reason; } catch { /* a success has no body */ } done({ status, ...(typeof reason === "string" ? { reason } : {}) }); });
    stream.end(body);
  });
  return Object.assign(send, { close: () => line?.close() });
}

export class Push {
  /** Whether Apple accepts the key for notifications. The same key can be valid for the sign-in only. */
  ready = false;
  private proof?: { token: string; until: number };

  constructor(private readonly pool: pg.Pool, private readonly config: Pick<Config, "app" | "apple">, private readonly send: PushSender = applePush()) {}

  /** Rings a phone that does not exist. Apple complains about the phone if the key is good, and about the key if not. */
  async probe(): Promise<boolean> {
    if (!this.config.apple || this.ready) return this.ready;
    try {
      const { status, reason } = await this.ring("0".repeat(64), { aps: {} }, "probe");
      this.ready = status === 400 && reason === "BadDeviceToken";
      if (!this.ready) logger.warn({ status, reason }, "Apple does not accept the key for notifications");
    } catch (error) { logger.warn({ err: String(error) }, "Apple's notification service was not reached"); }
    return this.ready;
  }

  /** Keeps the ticket of a phone that is already known, so that the server it was given to need not hear of it again. */
  async register(body: { token?: unknown; ticket?: unknown }, language: Language): Promise<{ ticket: string }> {
    if (!this.ready) throw new Refused("invalid", 404);
    const token = typeof body.token === "string" ? body.token.toLowerCase() : "";
    if (!/^(?:[0-9a-f]{2}){32,100}$/.test(token)) throw new Refused("device");
    if (isTicket(body.ticket)) {
      const { rowCount } = await this.pool.query("UPDATE devices SET seen_at=now(), language=$3 WHERE token=$1 AND digest=$2", [token, digest(body.ticket), language]);
      if (rowCount) return { ticket: body.ticket };
    }
    const ticket = randomBytes(32).toString("base64url");
    // A new ticket ends the old one, and with it the account that was behind it.
    await this.pool.query(`INSERT INTO devices(token,digest,language) VALUES($1,$2,$3)
      ON CONFLICT (token) DO UPDATE SET digest=$2, language=$3, account_id=NULL, follow_id=NULL, seen_at=now()`, [token, digest(ticket), language]);
    return { ticket };
  }

  async remove(ticket: unknown): Promise<void> {
    if (isTicket(ticket)) await this.pool.query("DELETE FROM devices WHERE digest=$1", [digest(ticket)]);
  }

  /** The phone of somebody who is signed in here. */
  async bind(ticket: unknown, account: string): Promise<boolean> {
    if (!this.ready || !isTicket(ticket)) return false;
    return !!(await this.pool.query("UPDATE devices SET account_id=$2, follow_id=NULL WHERE digest=$1", [digest(ticket), account])).rowCount;
  }

  /** Whoever closes the app during an answer hears when it is there. It is over once it was looked at. */
  async follow(ticket: unknown, account: string, conversation: number): Promise<boolean> {
    if (!this.ready || !isTicket(ticket)) return false;
    return !!(await this.pool.query(`UPDATE devices SET follow_id=$3, follow_after=(SELECT coalesce(max(id),0) FROM messages WHERE conversation_id=$3 AND role='user'), follow_since=now()
      WHERE digest=$1 AND account_id=$2 AND EXISTS (SELECT 1 FROM conversations WHERE id=$3 AND account_id=$2)`, [digest(ticket), account, conversation])).rowCount;
  }

  /** For a Lukas that runs somewhere else. It knows the ticket and nothing about the phone. */
  async relay(body: { ticket?: unknown; kind?: unknown; badge?: unknown; conversation?: unknown; reference?: unknown }): Promise<"sent" | "gone" | "tooMany"> {
    if (typeof body.kind !== "string" || !Object.hasOwn(PUSH_KINDS, body.kind)) throw new Refused("invalid");
    if (!isTicket(body.ticket)) return "gone";
    const { rows: [device] } = await this.pool.query<Device & { sent: number }>(`UPDATE devices SET sent=CASE WHEN sent_since<now()-interval '1 hour' THEN 1 ELSE sent+1 END,
      sent_since=CASE WHEN sent_since<now()-interval '1 hour' THEN now() ELSE sent_since END WHERE digest=$1 RETURNING token, language, sent`, [digest(body.ticket)]);
    if (!device) return "gone";
    if (device.sent > PER_HOUR) return "tooMany";
    return await this.tell(device, body.kind as PushKind, { badge: Number(body.badge), conversation: Number(body.conversation), reference: body.reference }) ? "sent" : "gone";
  }

  /** All phones of an account, for example when a job is done. */
  async tellAccount(account: string, kind: PushKind, more: { badge?: number; conversation?: number } = {}): Promise<void> {
    if (!this.ready) return;
    const { rows } = await this.pool.query<Device>("SELECT token, language FROM devices WHERE account_id=$1", [account]);
    for (const device of rows) await this.tell(device, kind, more);
  }

  /** Answers that somebody waits for with a closed app. One instance takes each of them. */
  async tick(): Promise<void> {
    if (!this.ready) return;
    const { rows } = await this.pool.query<Device & { conversation: number; seen: boolean }>(`UPDATE devices d SET follow_id=NULL FROM (
        SELECT f.token, f.follow_id AS conversation, m.id<=coalesce(c.seen_message_id,0) AS seen FROM devices f JOIN conversations c ON c.id=f.follow_id
        JOIN LATERAL (SELECT max(id) AS id FROM messages WHERE conversation_id=c.id AND role='assistant' AND id>f.follow_after) m ON m.id IS NOT NULL
        ORDER BY f.token LIMIT 50 FOR UPDATE OF f SKIP LOCKED) o
      WHERE d.token=o.token RETURNING d.token, d.language, o.conversation, o.seen`);
    for (const { seen, conversation, ...device } of rows) if (!seen) await this.tell(device, "answer", { conversation });
  }

  /** false: the phone no longer has the app. */
  private async tell({ token, language }: Device, kind: PushKind, more: { badge?: number; conversation?: number; reference?: unknown }): Promise<boolean> {
    const badge = Number.isInteger(more.badge) && more.badge! >= 0 ? Math.min(more.badge!, 999) : undefined, conversation = positiveId(String(more.conversation)) || undefined;
    let answer: AppleAnswer;
    try {
      const decision = kind === "decision" ? decisionNotice(more.reference, language) : undefined;
      answer = await this.ring(token, {
        aps: { alert: { title: "L.U.K.A.S.", body: decision?.text ?? PUSH_KINDS[kind][languageOf(language)] },
          sound: "default", ...(badge === undefined ? {} : { badge }), ...(decision ? { category: "lukas.approval" } : {}) },
        kind, ...(decision ? { reference: decision.reference } : conversation ? { conversation } : {})
      }, decision ? digest(decision.reference) : kind + (conversation ? "-" + conversation : ""));
    } catch (error) { logger.warn({ err: String(error) }, "A notification did not reach Apple"); return true; }
    if (answer.status === 410 || answer.reason === "BadDeviceToken" || answer.reason === "DeviceTokenNotForTopic") {
      await this.pool.query("DELETE FROM devices WHERE token=$1", [token]);
      return false;
    }
    if (answer.status !== 200) logger.warn({ status: answer.status, reason: answer.reason }, "Apple did not take a notification");
    return true;
  }

  private async ring(token: string, payload: object, collapse: string): Promise<AppleAnswer> {
    const { app, apple } = this.config, now = Date.now();
    // Apple refuses a proof that is older than an hour and one that is new for every notification.
    if (!this.proof || this.proof.until < now) this.proof = {
      token: await new SignJWT().setProtectedHeader({ alg: "ES256", kid: apple!.keyId }).setIssuer(apple!.team).setIssuedAt().sign(await importPKCS8(apple!.key, "ES256")), until: now + 0.7 * HOUR };
    return this.send(token, { authorization: "bearer " + this.proof.token, "apns-topic": app, "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(Math.floor((now + 24 * HOUR) / 1000)), "apns-collapse-id": collapse }, JSON.stringify(payload));
  }
}
