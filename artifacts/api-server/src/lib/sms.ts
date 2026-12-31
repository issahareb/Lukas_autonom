// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { moduleEnabled } from "./modules";
import { libSmsMessages as localizedCopy } from "../locales/de";
import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { smsMessages, phoneNumbers } from "@workspace/db";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { logger } from "./logger";
import { withActionLedger, type DispatchRef } from "./action-ledger";

import { displaySmsReceipt, smsSize } from "@workspace/lukas-core/sms";
import { alertSmsProblem, processEarlySignal, smsReportReminderMinutes } from "./sms-delivery";
import { parseSmsSubmission, readSmsResponse } from "./sms-gateway";

export class SmsInputError extends Error {}

const API_BASE = "https://rest.clicksend.com/v3";

export type SmsResult = {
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

export function hasSmsCredentials(): boolean {
  return Boolean(process.env.CLICKSEND_USERNAME?.trim() && process.env.CLICKSEND_API_KEY?.trim());
}

/** The sender that the recipient sees. Empty = the account number. */
function sender(): string | undefined {
  return (process.env.CLICKSEND_SENDER ?? process.env.CLICKSEND_ABSENDER)?.trim() || undefined;
}

/** Accept a domestic prefix only when the operator explicitly supplies its country code. */
export function normalizeNumber(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const compact = raw.replace(/[\s/\-().]/g, "");
  const international = /^\+[1-9]\d{7,14}$/;
  if (international.test(compact)) return compact;
  const country = (process.env.LUKAS_SMS_COUNTRY_CODE ?? process.env.LUKAS_LAENDERVORWAHL)?.trim();
  if (!country || !/^\+[1-9]\d{0,2}$/.test(country) || !/^0[1-9]\d{6,13}$/.test(compact)) return null;
  const number = country + compact.slice(1);
  return international.test(number) ? number : null;
}

export function segments(text: string): number {
  return smsSize(text).parts;
}

function fingerprintFor(number: string, text: string, source: string) {
  // Keep the historical storage format. Check both sources across a rolling upgrade.
  return createHash("sha256").update(`${number}\u0000${text}\u0000${source}`).digest("hex").slice(0, 32);
}

export async function sendSms(opts: {
  workStep?: import("./work-progress").StepBinding;
  an: string;
  text: string;
  quelle?: "dashboard" | "lukas";
  conversationId?: number;
}): Promise<SmsResult> {
  if (!moduleEnabled("sms")) throw new SmsInputError("SMS module disabled");
  const text = typeof opts.text === "string" ? opts.text.trim() : "";
  const sourceValue = opts.quelle ?? "dashboard";

  if (!text) throw new SmsInputError(localizedCopy.sendSmsWithoutTextNoTextMessage);
  if (text.length > 1200) {
    throw new SmsInputError(
      localizedCopy.sendSmsMessageCharactersLongAboutBecomes(`${text.length}`) +
        localizedCopy.sendSmsChainDozenIndividualTextMessages,
    );
  }

  const number = normalizeNumber(opts.an);
  if (!number) {
    throw new SmsInputError(
      localizedCopy.sendSmsNotInternationalNumber(`${opts.an}`) + localizedCopy.sendSmsAreNotAdvisedTextMessage,
    );
  }

  // Both entry points use the same normalized hold. An unconfirmed SMS
  // cannot be retried by changing the source or waiting out the UX window.
  let pendingReceipt: { id: number; reference: string; digest: string } | undefined;
  const raw = await withActionLedger("send_sms", { an: number, text }, opts.conversationId, async (dispatch) => {
    const result = await sendOnce(number, text, sourceValue, dispatch, (signal) => {
      pendingReceipt = signal;
    });
    return JSON.stringify({
      status:
        result.wiederholung ? "blocked" : result.status === "uncertain" ? "uncertain" : result.ok ? "accepted" : "blocked",
      result,
    });
  }, undefined, undefined, opts.workStep);
  if (pendingReceipt) {
    const { id, reference, digest } = pendingReceipt;
    await processEarlySignal(id, reference, digest).catch(() =>
      logger.warn({ id }, "Early SMS delivery report could not be verified"),
    );
  }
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

async function sendOnce(
  number: string,
  text: string,
  sourceValue: "dashboard" | "lukas",
  dispatch: DispatchRef,
  defer: (signal: { id: number; reference: string; digest: string }) => void,
): Promise<SmsResult> {
  const fingerprint = fingerprintFor(number, text, sourceValue);
  const alternate = fingerprintFor(number, text, sourceValue === "dashboard" ? "lukas" : "dashboard");
  // created_at comes from PostgreSQL. Read the other end of the window
  // on the same clock, including when a second process handles the retry.
  const windowStart = sql<Date>`statement_timestamp() - interval '5 minutes'`;
  const [alreadyOut] = await db.select().from(smsMessages)
    .where(and(inArray(smsMessages.fingerabdruck, [fingerprint, alternate]), gte(smsMessages.createdAt, windowStart)))
    .orderBy(desc(smsMessages.createdAt)).limit(1);

  if (alreadyOut) {
    logger.info(
      { id: alreadyOut.id },
      "Recent SMS attempt retained. No duplicate submitted.",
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
      throw new SmsInputError(localizedCopy.sendSmsPhoneListLockedNothingGoes(`${number}`));
    }
  }

  if (!hasSmsCredentials()) {
    throw new SmsInputError(
      localizedCopy.sendSmsSmsAccessDataMissingClicksend +
        localizedCopy.sendSmsOptionalClicksendAbsenderVisibleSender,
    );
  }

  const auth = Buffer.from(
    `${process.env.CLICKSEND_USERNAME!.trim()}:${process.env.CLICKSEND_API_KEY!.trim()}`,
  ).toString("base64");

  // Bind the new SMS to this single action before any gateway traffic.
  // Read back each write inside its transaction. RETURNING is evaluated
  // before an AFTER trigger can change or remove the same record.
  const matchesAttempt = (row: typeof smsMessages.$inferSelect) =>
    row.actionId === dispatch.actionId && row.richtung === "raus" &&
    row.fingerabdruck === fingerprint && row.nummer === number &&
    row.quelle === sourceValue && row.text === text && row.deliveryState == null &&
    row.deliveryCode == null && row.deliveryAt == null && row.deliveryCheckedAt == null &&
    row.deliveryNoticeId == null;
  const line = await db.transaction(async (tx) => {
    dispatch.assertLive();
    const [inserted] = await tx.insert(smsMessages).values({
      richtung: "raus",
      nummer: number,
      text,
      quelle: sourceValue,
      status: "offen",
      fingerabdruck: fingerprint,
      actionId: dispatch.actionId,
    }).returning({ id: smsMessages.id, createdAt: smsMessages.createdAt });
    if (!inserted) throw new Error("Missing SMS reservation");
    const [saved] = await tx.select().from(smsMessages).where(eq(smsMessages.id, inserted.id)).limit(1);
    if (!saved || !matchesAttempt(saved) || saved.createdAt.getTime() !== inserted.createdAt.getTime() ||
        saved.status !== "offen" || saved.anbieterId !== null || saved.deliverySignal != null ||
        saved.deliveryReminderMinutes != null) {
      throw new Error("SMS reservation could not be verified");
    }
    return saved;
  });

  try {
    dispatch.assertLive();
    const answer = await fetch(`${API_BASE}/sms/send`, {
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

    const acknowledgement = parseSmsSubmission(answer.status, await readSmsResponse(answer), {
      number, text, correlation: `${sourceValue}-${line.id}`,
    });
    const status = acknowledgement?.status ?? "uncertain";
    const reference = acknowledgement?.reference;
    const price = acknowledgement?.price;
    const ok = reference !== undefined;
    const reminder = ok ? smsReportReminderMinutes() : null;

    const saved = await db.transaction(async (tx) => {
      const [updated] = await tx.update(smsMessages).set({
        status,
        deliverySignal: ok ? undefined : null,
        deliveryReminderMinutes: reminder,
        anbieterId: reference ?? null,
        preis: price ?? null,
        fehler: ok ? null : status,
      }).where(and(
        eq(smsMessages.id, line.id), eq(smsMessages.actionId, dispatch.actionId), eq(smsMessages.status, "offen"),
      )).returning({ id: smsMessages.id });
      if (updated?.id !== line.id) throw new Error("Missing SMS submission record");
      const [record] = await tx.select().from(smsMessages).where(eq(smsMessages.id, line.id)).limit(1);
      if (!record || !matchesAttempt(record) || record.createdAt.getTime() !== line.createdAt.getTime() ||
          record.status !== status || record.anbieterId !== (reference ?? null) ||
          record.deliveryReminderMinutes !== reminder ||
          record.preis !== (price ?? null) || record.fehler !== (ok ? null : status)) {
        throw new Error("Inconsistent SMS submission record");
      }
      return record;
    });
    if (ok && saved.deliverySignal) defer({ id: line.id, reference, digest: saved.deliverySignal });

    // Intentionally without text and without access data in the protocol.
    logger.info({ status, source: sourceValue, segments: segments(text) }, "SMS gateway result");
    if (!ok) await warnAboutSms(line.id);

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
      .set({ status: "uncertain", fehler: "No confirmed SMS acknowledgement", deliverySignal: null })
      .where(and(eq(smsMessages.id, line.id), eq(smsMessages.actionId, dispatch.actionId), eq(smsMessages.status, "offen")))
      .catch(() => {});
    logger.warn({ id: line.id }, "SMS acknowledgement uncertain");
    await warnAboutSms(line.id);
    return { ok: false, status: "uncertain", nummer: number, segmente: segments(text) };
  }
}

async function warnAboutSms(id: number) {
  // A notification outage must not change the dispatch outcome or provoke a retry.
  await alertSmsProblem(id).catch(() => logger.warn({ id }, "SMS warning could not be recorded"));
}

export async function listSms(limitValue = 50, id?: number) {
  // Match the ambiguity check in the provider lookup in the same read.
  const entries = await db.select({
    row: smsMessages,
    checkedNow: sql<number>`extract(epoch from statement_timestamp())::double precision * 1000`,
    shared: sql<boolean>`EXISTS (
      SELECT 1 FROM lukas_sms other
      WHERE other.anbieter_id=lukas_sms.anbieter_id AND other.id<>lukas_sms.id
    )`,
  }).from(smsMessages)
    .where(id == null ? undefined : eq(smsMessages.id, id))
    .orderBy(desc(smsMessages.createdAt), desc(smsMessages.id)).limit(limitValue);
  return entries.map(({ row, shared, checkedNow }) => ({
    ...row,
    deliveryState: row.richtung === "raus" && row.status === "SUCCESS"
      ? displaySmsReceipt(shared ? null : row.anbieterId, row, Number(checkedNow))
      : null,
  }));
}

/** Inbound content and caller ID are untrusted. Neither authorizes an action. */
export type SmsInbox = {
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

export function parseIncomingSms(raw: Record<string, unknown>) {
  const value = (...names: string[]): string => {
    for (const n of names) {
      const v = raw[n];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number") return String(v);
    }
    return "";
  };

  const rawNumber = value("from", "originalsenderid", "sender", "msisdn");
  const body = value("body", "message", "text");
  const number = normalizeNumber(rawNumber) ?? rawNumber;
  return { number, body, text: body.slice(0, 2000), to: value("to") };
}

export async function receiveSms(raw: Record<string, unknown>): Promise<SmsInbox> {
  const { number, text } = parseIncomingSms(raw);

  if (!text || !number) {
    logger.warn("Incoming SMS without number or text discarded");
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
  } catch {
    logger.debug("Could not check the incoming phone number");
  }

  if (tier === "gesperrt") {
    logger.info("SMS from blocked number filed without notification");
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
    logger.warn("Incoming SMS not stored. Notification still requested.");
  }

  logger.info({ tier, length: text.length, saved }, "SMS received");
  return { angenommen: true, gespeichert: saved, nummer: number, text, stufe: tier };
}

// Preserve the existing module API for consumers.
export type { SmsResult as SmsErgebnis };
export { hasSmsCredentials as zugangVorhanden };
export { normalizeNumber as normalisiereNummer };
export { segments as segmente };
export { sendSms as sendeSms };
export { listSms as letzteSms };
export type { SmsInbox as SmsEingang };
export { receiveSms as nimmSmsEntgegen };
