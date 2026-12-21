// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Count GSM septets or UTF-16 code units, including extension and surrogate pairs. */
const GSM =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const EXTENDED = "\f^{}\\[~]|€";

export function smsSize(text: string) {
  const characters = Array.from(text);
  const unicode = characters.some((c) => !GSM.includes(c) && !EXTENDED.includes(c));
  const size = (c: string) => (unicode ? c.length : EXTENDED.includes(c) ? 2 : 1);
  const units = characters.reduce((total, c) => total + size(c), 0);
  const single = unicode ? 70 : 160;
  if (units <= single) return { unicode, units, parts: units ? 1 : 0 };
  const joined = unicode ? 67 : 153;
  let parts = 1,
    remaining = joined;
  for (const c of characters) {
    const width = size(c);
    // Keep an extension escape or high surrogate with the following code unit.
    if (width > remaining) {
      parts++;
      remaining = joined;
    }
    remaining -= width;
  }
  return { unicode, units, parts };
}

export const smsClockToleranceMs = 300_000;

export function validSmsReference(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);
}

type ReceiptFields = {
  createdAt: Date | string;
  deliveryAt?: Date | string | null;
  deliveryCheckedAt?: Date | string | null;
  deliveryCode?: number | null;
  deliveryState?: string | null;
};

function instant(value: Date | string | null | undefined): number {
  if (value instanceof Date) return value.getTime();
  // The HTTP API serializes PostgreSQL timestamps as UTC ISO strings.
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))
    return NaN;
  const parsed = Date.parse(value);
  // Date.parse can carry an impossible date (November 31) into the next month.
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19)
    ? parsed
    : NaN;
}

/** Recheck saved evidence after a restore and when reading an older server.
 * The server supplies a reference only if it belongs to a single SMS. */
export function displaySmsReceipt(reference: unknown, fields: ReceiptFields) {
  const { deliveryCode: code, deliveryState: state } = fields;
  if (state == null) return null;
  if (state === "conflict" || state === "unconfirmed") return state;
  if (!validSmsReference(reference)) return "unconfirmed";
  const submitted = instant(fields.createdAt);
  const event = instant(fields.deliveryAt);
  const checked = instant(fields.deliveryCheckedAt);
  if (
    ![submitted, event, checked].every(Number.isFinite) ||
    checked < submitted - smsClockToleranceMs ||
    event < submitted - smsClockToleranceMs ||
    event > checked + smsClockToleranceMs
  ) return "unconfirmed";
  if (state === "delivered" && code === 201) return state;
  if (state === "failed" && code === 301) return state;
  if (state === "pending" && (code === 200 || code === 300)) return state;
  return "unconfirmed";
}
