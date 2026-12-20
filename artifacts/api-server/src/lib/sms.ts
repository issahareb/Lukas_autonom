// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSmsMessages as localizedCopy } from "../locales/de";
import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { smsNachrichten as smsMessages, telefonNummern as phoneNumbers } from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { logger } from "./logger";
import { mitAktionsbuch as withActionLedger } from "./action-ledger";

/*
 * SMS via ClickSend. Why not via Twilio, when the phone is hanging there: Operator has chosen
 * ClickSent. For the code it is just another endpoint anyway — the rules around it are the same and
 * are here, not with the provider. Three rules, and all three for one reason: a text message is gone
 * once it's gone. There's no picking it up and no waste bin. 1. Just real numbers in international
 * spelling. "0171 1234" is not an address, but a guess. 2. Anyone who is on the phone list as GREEND
 * will not get a text message either. It would be absurd to reject a number on the phone and then
 * text her. 3.Every message is logged, regardless of whether the operator typed it or Lukas phrased
 * it.
 */

const BASIS = "https://rest.clicksend.com/v3";

/*
 * How long the same message is considered a repeat attempt. Five minutes: long enough for each retry
 * a train generates (timeout, net break, a second attempt on the model), short enough that "I'm
 * right there" goes through later in the day.
 */
const IDEMPOTENCY_WINDOW_MS = 5 * 60 * 1000;

type SmsResult = {
  ok: boolean;
  status: string;
  nummer: string;
  segmente: number;
  preis?: string;
  fehler?: string;
  reference?: string;
  /** Wasn’t sent again because the same message was just coming out. */
  wiederholung?: boolean;
};

function accessExisting(): boolean {
  return Boolean(process.env.CLICKSEND_USERNAME?.trim() && process.env.CLICKSEND_API_KEY?.trim());
}

/** The sender that the recipient sees. Empty = the account number. */
function sender(): string | undefined {
  return process.env.CLICKSEND_ABSENDER?.trim() || undefined;
}

/**
 * You can write German numbers in everyday life with leading zero, which you can convert if you know
 * it's a German one, so it can only be done with expressive prefixes from the surrounding area.
 * Guesses would be the wrong service to the customer here: the SMS would go to someone.
 */
function normalizeNumber(raw: string): string | null {
  const knapp = String(raw ?? "").replace(/[\s/\-().]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(knapp)) return knapp;

  const land = process.env.LUKAS_LAENDERVORWAHL?.trim();
  if (land && /^0[1-9]\d{6,13}$/.test(knapp)) {
    return `${land}${knapp.slice(1)}`;
  }
  return null;
}

/*
 * The alphabet that makes a text "cheap" -- if the text fits in here, 160 characters go into a
 * message. A single character outside — an emoji, a typographical indent, a Word indent — will turn
 * the whole message to Unicode, and then it's 70.
 */
const GSM7 =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà" +
  "^{}\\[~]|€";

function segments(text: string): number {
  const unicode = [...text].some((z) => !GSM7.includes(z));
  const individual = unicode ? 70 : 160;
  const inChain = unicode ? 67 : 153;
  if (text.length <= individual) return 1;
  return Math.ceil(text.length / inChain);
}

async function sendSms(opts: {
  workStep?: import("./work-progress").StepBinding;
  an: string;
  text: string;
  quelle?: "dashboard" | "lukas";
  conversationId?: number;
}): Promise<SmsResult> {
  const text = String(opts.text ?? "").trim();
  const sourceValue = opts.quelle ?? "dashboard";

  if (!text) throw new Error(localizedCopy.sendSmsWithoutTextNoTextMessage);
  if (text.length > 1200) {
    throw new Error(
      localizedCopy.sendSmsMessageCharactersLongAboutBecomes(`${text.length}`) +
        localizedCopy.sendSmsChainDozenIndividualTextMessages,
    );
  }

  const number = normalizeNumber(opts.an);
  if (!number) {
    throw new Error(
      localizedCopy.sendSmsNotInternationalNumber(`${opts.an}`) + localizedCopy.sendSmsAreNotAdvisedTextMessage,
    );
  }

  // Both entry points use the same normalized hold. An unconfirmed SMS
  // cannot be retried by changing the source or waiting out the UX window.
  const raw = await withActionLedger("send_sms", { an: number, text }, opts.conversationId, async () => {
    const result = await sendOnce(number, text, sourceValue);
    return JSON.stringify({
      status:
        result.status === "uncertain" ? "uncertain" : result.ok && !result.wiederholung ? "accepted" : "blocked",
      result,
    });
  }, undefined, undefined, opts.workStep);
  try {
    const envelope = JSON.parse(raw);
    if (envelope.result && typeof envelope.result.ok === "boolean") return envelope.result;
  } catch {
    // Busy or held ledger entries return a human-readable status.
  }
  return {
    ok: false,
    nummer: number,
    status: "uncertain",
    segmente: 0,
    fehler: "Check the action ledger before retrying.",
  };
}

async function sendOnce(number: string, text: string, sourceValue: "dashboard" | "lukas"): Promise<SmsResult> {
  /*
   * The same message is not sent twice. The process that this is against: the text goes out, then
   * the connection breaks off, the call looks like it has failed, the agent tries again. The
   * recipient gets it double, she is paid twice — and none of it can be brought back. The
   * fingerprint is deliberately content (number + text + source) and not a key given by the caller:
   * the re-try comes from the model, and that cannot lead to a stable key. Too short and the
   * protection does not work; too long and "Am there" can not be sent twice on the same day.
   */
  const fingerprint = createHash("sha256")
    .update(`${number}\u0000${text}\u0000${sourceValue}`)
    .digest("hex")
    .slice(0, 32);
  const windowStart = new Date(Date.now() - IDEMPOTENCY_WINDOW_MS);
  const [alreadyOut] = await db
    .select()
    .from(smsMessages)
    .where(and(eq(smsMessages.fingerabdruck, fingerprint), gte(smsMessages.createdAt, windowStart)))
    .limit(1);

  if (alreadyOut) {
    logger.info(
      { nummer: number, fingerabdruck: fingerprint, id: alreadyOut.id },
      "The same text message recently came out — not resent",
    );
    return {
      ok: alreadyOut.status === "SUCCESS" && Boolean(alreadyOut.anbieterId),
      nummer: number,
      status: alreadyOut.status,
      segmente: 0,
      preis: alreadyOut.preis ?? undefined,
      wiederholung: true,
    };
  }

  // Anyone who is rejected on the phone will not receive a text message.
  // Current contacts are stored as digits. Retain the older '+' spelling.
  for (const key of [number.slice(1), number]) {
    const [entry] = await db.select().from(phoneNumbers).where(eq(phoneNumbers.nummer, key)).limit(1);
    if (entry?.stufe === "gesperrt") {
      throw new Error(localizedCopy.sendSmsPhoneListLockedNothingGoes(`${number}`));
    }
  }

  if (!accessExisting()) {
    throw new Error(
      localizedCopy.sendSmsSmsAccessDataMissingClicksend +
        localizedCopy.sendSmsOptionalClicksendAbsenderVisibleSender,
    );
  }

  const auth = Buffer.from(
    `${process.env.CLICKSEND_USERNAME!.trim()}:${process.env.CLICKSEND_API_KEY!.trim()}`,
  ).toString("base64");

  const [line] = await db
    .insert(smsMessages)
    // Reserve the fingerprint before sending so concurrent attempts can see the pending row.
    .values({
      richtung: "raus",
      nummer: number,
      text,
      quelle: sourceValue,
      status: "offen",
      fingerabdruck: fingerprint,
    })
    .returning();

  try {
    const answer = await fetch(`${BASIS}/sms/send`, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          {
            to: number,
            body: text,
            ...(sender() ? { from: sender() } : {}),
            source: "lukas",
            custom_string: `${sourceValue}-${line.id}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });

    const raw = await answer.text();
    let dataValue: any = null;
    try {
      dataValue = JSON.parse(raw);
    } catch {
      /* The response body below provides the diagnostic. */
    }

    const notices = dataValue?.data?.messages;
    const notice = Array.isArray(notices) && notices.length === 1 ? notices[0] : null;
    const reference = notice?.message_id;
    const accepted =
      answer.ok &&
      notice?.status === "SUCCESS" &&
      (dataValue?.response_code === undefined || dataValue.response_code === "SUCCESS") &&
      typeof reference === "string" &&
      /^[\w:.-]{1,160}$/.test(reference) &&
      (notice?.to === undefined || String(notice.to).replace(/^\+/, "") === number.slice(1));
    const code = notice?.status ?? dataValue?.response_code;
    const rejected = answer.status >= 400 && answer.status < 500 && answer.status !== 408 && !reference;
    const status = accepted
      ? "SUCCESS"
      : rejected && typeof code === "string" && /^[A-Z_]{1,60}$/.test(code) && code !== "SUCCESS"
        ? code
        : rejected
          ? "failed"
          : "uncertain";
    const ok = accepted;
    const price =
      notice?.message_price != null && /^\d+(\.\d+)?$/.test(String(notice.message_price))
        ? String(notice.message_price)
        : undefined;

    await db
      .update(smsMessages)
      .set({
        status,
        anbieterId: ok ? reference : null,
        preis: price ?? null,
        fehler: ok ? null : status,
      })
      .where(eq(smsMessages.id, line.id));

    // Intentionally without text and without access data in the protocol.
    logger.info({ status, quelle: sourceValue, segmente: segments(text) }, "SMS gateway result");

    return {
      ok,
      status,
      nummer: number,
      segmente: segments(text),
      preis: price,
      reference: ok ? reference : undefined,
      fehler: ok ? undefined : status,
    };
  } catch {
    await db
      .update(smsMessages)
      .set({ status: "uncertain", fehler: "No confirmed SMS acknowledgement" })
      .where(eq(smsMessages.id, line.id))
      .catch(() => {});
    logger.warn({ id: line.id }, "SMS acknowledgement uncertain");
    return { ok: false, status: "uncertain", nummer: number, segmente: segments(text) };
  }
}

async function lastSms(limitValue = 50) {
  return db.select().from(smsMessages).orderBy(desc(smsMessages.createdAt)).limit(limitValue);
}

/*
 * Incoming text messages. There hasn't been any before: someone responded to a text message, didn't
 * get it anywhere. For an agent who sends messages, that's half a line — he talks but doesn't
 * listen. ClickSend delivers incoming messages via webhook. The format is named differently
 * depending on the setting (from/originalenderid, body/message), so it is read tolerantly instead of
 * insisting on a field. WHO WRITS DECIDES NOTHING. The message is dropped and the operator is
 * reported — it doesn't release tools and releases anything, and the text message isn't
 * authenticated, the sender number claims the network, and anything else would be a way to control
 * Lukas from the outside.
 */
type SmsInbox = {
  /**
   * The message was readable — the number and text are there. Consciously separate from `stored':
   * whether we could file it is a question to our database, not to the sender. If you put both in a
   * field, the operator will not report anything more in the event of a disruption – and the message
   * is then without a trace, even though it had arrived.
   */
  angenommen: boolean;
  gespeichert: boolean;
  nummer: string;
  text: string;
  stufe: string;
};

async function takeSmsOpposite(raw: Record<string, unknown>): Promise<SmsInbox> {
  const value = (...names: string[]): string => {
    for (const n of names) {
      const v = raw[n];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number") return String(v);
    }
    return "";
  };

  const rawNumber = value("from", "originalsenderid", "sender", "msisdn");
  const text = value("body", "message", "text").slice(0, 2000);
  const number = normalizeNumber(rawNumber) ?? rawNumber;

  if (!text || !number) {
    logger.warn({ felder: Object.keys(raw) }, "Incoming SMS without number or text — discarded");
    return { angenommen: false, gespeichert: false, nummer: number, text, stufe: "unbekannt" };
  }

  /*
   * The same block list as on the phone. If you are rejected, Lukas should not reach by SMS -
   * otherwise the block would only be half the door.
   */
  let tier = "oeffentlich";
  try {
    const [entry] = await db
      .select()
      .from(phoneNumbers)
      .where(eq(phoneNumbers.nummer, number.replace(/[^0-9]/g, "").replace(/^00/, "")))
      .limit(1);
    if (entry) tier = entry.stufe;
  } catch (err) {
    logger.debug({ err }, "Stage of incoming number not determinable");
  }

  if (tier === "gesperrt") {
    logger.info({ nummer: number }, "SMS from blocked number — filed but not reported");
  }

  /*
   * If the dropout fails, the message has arrived anyway, so the error is only recorded here and not
   * thrown: operator should see it, right then. A disruption in our database must not cause a
   * customer’s message to disappear silently – that would be the most expensive of all silent
   * errors.
   */
  let saved = true;
  try {
    await db
      .insert(smsMessages)
      .values({ richtung: "rein", nummer: number, text, quelle: "antwort", status: "empfangen" });
  } catch (err) {
    saved = false;
    logger.warn({ err, nummer: number }, "Incoming SMS not stored — still reported");
  }

  logger.info({ nummer: number, stufe: tier, laenge: text.length, gespeichert: saved }, "SMS received");
  return { angenommen: true, gespeichert: saved, nummer: number, text, stufe: tier };
}

// Preserve the existing module API for consumers.
export type { SmsResult as SmsErgebnis };
export { accessExisting as zugangVorhanden };
export { normalizeNumber as normalisiereNummer };
export { segments as segmente };
export { sendSms as sendeSms };
export { lastSms as letzteSms };
export type { SmsInbox as SmsEingang };
export { takeSmsOpposite as nimmSmsEntgegen };
