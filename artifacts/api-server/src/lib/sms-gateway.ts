// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { validSmsReference } from "./sms-report";

/** Limit both receipt and submission acknowledgements, including compressed
 * responses that expand beyond the advertised HTTP payload size. */
export async function readSmsResponse(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing SMS response");
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 32_768) throw new Error("SMS response too large");
      if (item.value.byteLength) parts.push(Buffer.from(item.value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))) as unknown;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// https://developers.clicksend.com/docs#application-status-codes
// Keep ambiguous cases such as THROTTLED (a recent identical message),
// ALREADY_EXISTS and internal errors on hold. Never persist arbitrary
// provider text as an operator-visible status.
const refusals = new Set([
  "MISSING_CREDENTIALS",
  "ACCOUNT_NOT_ACTIVATED",
  "INVALID_RECIPIENT",
  "INVALID_SENDER_ID",
  "INSUFFICIENT_CREDIT",
  "INVALID_CREDENTIALS",
  "COUNTRY_NOT_ENABLED",
  "EMPTY_MESSAGE",
  "TOO_MANY_RECIPIENTS",
  "MISSING_REQUIRED_FIELDS",
  "INVALID_SCHEDULE",
  "REGISTRATION_NEEDED",
]);
const httpErrors = new Map([
  [400, "BAD_REQUEST"],
  [401, "UNAUTHORIZED"],
  [403, "FORBIDDEN"],
  [404, "NOT_FOUND"],
  [405, "METHOD_NOT_ALLOWED"],
  [429, "TOO_MANY_REQUESTS"],
]);

export function isSmsRefusal(status: string) {
  return refusals.has(status) || [...httpErrors.values()].includes(status);
}

type Expected = { number: string; text: string; correlation: string };
type Submission = { status: string; reference?: string; price?: string };

function matches(message: Record<string, unknown>, expected: Expected) {
  const to = message.to;
  return (
    (message.custom_string == null || message.custom_string === expected.correlation) &&
    (message.message_type == null ||
      (typeof message.message_type === "string" && /^sms$/i.test(message.message_type))) &&
    (message.body == null || message.body === expected.text) &&
    (to === undefined ||
      ((typeof to === "string" || Number.isSafeInteger(to)) &&
        String(to).replace(/^\+/, "") === expected.number.slice(1)))
  );
}

/** An unrecognized or contradictory response cannot release an action hold. */
export function parseSmsSubmission(http: number, payload: unknown, expected: Expected): Submission | null {
  if (
    !object(payload) ||
    (payload.http_code !== undefined && payload.http_code !== http && payload.http_code !== String(http))
  )
    return null;
  const data = payload.data;
  if (data != null && !object(data) && !(Array.isArray(data) && data.length === 0)) return null;
  const details = object(data) ? data : {};
  if (!matches(payload, expected) || !matches(details, expected)) return null;
  const messages = details.messages;
  if (messages != null && (!Array.isArray(messages) || messages.length > 1)) return null;
  const message: unknown = Array.isArray(messages) ? messages[0] : undefined;
  if (message !== undefined && (!object(message) || !matches(message, expected))) return null;
  const reference = message?.message_id;
  if (
    (payload.message_id != null && payload.message_id !== reference) ||
    (details.message_id != null && details.message_id !== reference)
  )
    return null;
  for (const wrapper of [payload, details]) {
    if (
      wrapper.status !== undefined &&
      wrapper.status !== payload.response_code &&
      wrapper.status !== message?.status
    )
      return null;
  }
  if (http >= 200 && http < 300) {
    if (
      message?.status !== "SUCCESS" ||
      !validSmsReference(reference) ||
      (payload.response_code !== undefined && payload.response_code !== "SUCCESS")
    )
      return null;
    const value = message.message_price;
    const price =
      (typeof value === "number" || typeof value === "string") && /^\d+(?:\.\d+)?$/.test(String(value))
        ? String(value)
        : undefined;
    return { status: "SUCCESS", reference, price };
  }
  const label = httpErrors.get(http);
  const code = payload.response_code;
  if (!label || reference != null || typeof code !== "string" || (code !== label && !refusals.has(code)))
    return null;
  if (message === undefined) return { status: code };
  const reason = message.status;
  if (typeof reason !== "string" || (reason !== code && (code !== label || !refusals.has(reason))))
    return null;
  return { status: reason };
}
