// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** ClickSend's HTTP status and submission acknowledgement do not prove delivery.
 * Only parse responses from our own authenticated, message-specific GET. */
export type DeliveryState = "pending" | "delivered" | "failed" | "unconfirmed" | "conflict";
export type DeliveryReport = { state: Exclude<DeliveryState, "conflict">; code: number; at: Date };
export type SentMessage = {
  id: number;
  nummer: string;
  quelle: string;
  anbieter_id: string;
  created_at: Date;
  delivery_state: DeliveryState | null;
  delivery_at: Date | null;
  delivery_code: number | null;
  delivery_notice_id: number | null;
};

const skew = 300_000;

export function validSmsReference(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);
}

function asInteger(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^(?:0|[1-9]\d{0,12})$/.test(value)) return Number(value);
  return NaN;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseSmsReport(payload: unknown, sent: SentMessage, now = Date.now()): DeliveryReport | null {
  if (
    !object(payload) ||
    payload.response_code !== "SUCCESS" ||
    (payload.http_code !== undefined && asInteger(payload.http_code) !== 200)
  )
    return null;
  const report = payload.data;
  if (
    !object(report) ||
    report.message_id !== sent.anbieter_id ||
    (report.custom_string != null && report.custom_string !== `${sent.quelle}-${sent.id}`) ||
    (report.message_type != null &&
      !(typeof report.message_type === "string" && /^sms$/i.test(report.message_type)))
  )
    return null;
  if (
    report.to != null &&
    (!(typeof report.to === "string" && /^\+?[0-9]{8,15}$/.test(report.to)) ||
      report.to.replace(/^\+/, "") !== sent.nummer.replace(/^\+/, ""))
  )
    return null;

  const when = asInteger(report.timestamp) * 1000;
  const submitted = sent.created_at.getTime();
  if (!Number.isFinite(when) || !Number.isFinite(submitted) || when < submitted - skew || when > now + skew)
    return null;
  if (report.timestamp_send != null) {
    const sentAt = asInteger(report.timestamp_send) * 1000;
    if (!Number.isFinite(sentAt) || Math.abs(sentAt - submitted) > skew || sentAt > when + skew) return null;
  }
  const at = new Date(when);
  const code = asInteger(report.status_code);
  if (report.error_code != null && !Number.isFinite(asInteger(report.error_code))) return null;
  for (const label of [report.error_text, report.status_text]) {
    if (label != null && typeof label !== "string") return null;
  }
  const status = String(report.status_text ?? "").trim();
  const error = String(report.error_text ?? "").trim();
  // 300 is temporary. The carrier may still retry the original SMS.
  if (code === 200 || code === 300) return { state: "pending", code, at };
  const positive =
    /^(?:ok|sent|delivered|success|no error|(?:message )?delivered to (?:the )?handset)\.?$/i;
  if (code === 201) {
    if (report.error_code != null && asInteger(report.error_code) !== 0) return null;
    if ((status && !positive.test(status)) || (error && !positive.test(error))) return null;
    return { state: "delivered", code, at };
  }
  if (code !== 301) return null;
  const explanation = `${status} ${error}`;
  if (
    positive.test(status) ||
    positive.test(error) ||
    /\bdelivered to (?:the )?handset\b/i.test(explanation)
  )
    return null;

  // ClickSend lists an unknown subscriber, an unspecified failure and a
  // network delivery timeout as terminal failures. Only the cause is unknown.
  // Never confuse these with an absent receipt or an HTTP request timeout.
  const remaining = explanation.replace(
    /\b(?:unknown (?:subscriber|failure)|network timeout when delivering (?:the )?message)\b/gi,
    " ",
  );
  const uncertain =
    /\b(?:expire[ds]?|expiry|timeout|timed out|unknown|unconfirmed)\b/i.test(remaining) ||
    /\b(?:no|missing|absent|unavailable) (?:delivery )?(?:receipt|report)\b/i.test(remaining) ||
    /\b(?:receipt|report) (?:(?:is|was) )?(?:not (?:found|available|received|returned)|never (?:received|returned)|missing|absent|unavailable)\b/i.test(remaining);
  return { state: uncertain ? "unconfirmed" : "failed", code, at };
}

/** Receipts can arrive out of order or more than once. Two contradictory
 * terminal reports need human investigation, even in the same second. */
export function deliveryTransition(sent: SentMessage, report: DeliveryReport): DeliveryState | null {
  const prior = sent.delivery_state;
  const time = sent.delivery_at?.getTime();
  if (prior === "conflict" || (time != null && time > report.at.getTime())) return null;
  if (prior === "delivered" || prior === "failed") {
    if (report.state === "pending" || report.state === "unconfirmed") return null;
    if (prior !== report.state) return "conflict";
  }
  if (prior === "unconfirmed" && report.state === "pending") return null;
  if (prior === report.state && sent.delivery_code === report.code && time === report.at.getTime())
    return null;
  return report.state;
}
