// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { domainToASCII } from "node:url";
import addressParser from "nodemailer/lib/addressparser";
import { deliveryKey } from "./delivery-key";

// Validate what was shown for approval before allowing any SMTP handoff.
// Named recipients and quoted display names with commas are common.
const control = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

export function envelopeAddress(address: string): string {
  const parts = address.split("@");
  const [local, host] = parts;
  if (parts.length !== 2 || !local || !host || Buffer.byteLength(local) > 64 ||
      control.test(address) || /[\s<>,():;"\\[\]\/]/u.test(address) ||
      /^\.|\.$|\.\./u.test(local) || /[%#?]/.test(host)) throw Error("Invalid email address.");
  const domain = domainToASCII(host).toLowerCase();
  if (!domain || domain.split(".").some(label => !/^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label)) ||
      Buffer.byteLength(local) + 1 + domain.length > 254) throw Error("Invalid email domain.");
  return local + "@" + domain;
}

function mailboxes(to: string): string[] {
  const list: string[] = [];
  let quoted = false, escaped = false, start = 0;
  for (let i = 0; i < to.length; i++) {
    const char = to[i];
    if (escaped) { escaped = false; continue; }
    if (quoted && char === "\\") escaped = true;
    if (char === '"') quoted = !quoted;
    if (!quoted && char === ",") { list.push(to.slice(start, i).trim()); start = i + 1; }
  }
  if (quoted) throw Error("Incomplete email display name.");
  list.push(to.slice(start).trim());
  return list;
}

export function checkedRecipients(to: unknown, subject: unknown): Set<string> {
  if (typeof to !== "string" || typeof subject !== "string" || !to.trim() ||
      control.test(to) || control.test(subject) || to.length > 65536) throw Error("Invalid email headers.");
  const labels = mailboxes(to);
  const parsed = addressParser(to, { flatten: true });
  if (parsed.length !== labels.length) throw Error("Ambiguous recipients.");
  const recipients = new Set<string>();
  const seen = new Set<string>();
  labels.forEach((value, i) => {
    const named = value.match(/^[^<>@]*<([^<>]+)>$/u);
    const bare = (named?.[1] ?? value).trim();
    if (bare !== parsed[i]?.address) throw Error("Check each email address and its display name.");
    const address = envelopeAddress(bare);
    if (seen.has(address.toLowerCase())) throw Error("Repeated recipient.");
    seen.add(address.toLowerCase());
    recipients.add(address);
  });
  return recipients;
}

// Keep plain mailbox keys compatible with existing reservations. Approval
// always covers the original, unmodified arguments, including display names.
export function emailReservation(to: unknown, subject: unknown, body: unknown) {
  const recipients = [...checkedRecipients(to, subject)].sort();
  const key = deliveryKey(recipients.join(", "), subject, body);
  const legacy = deliveryKey(to, subject, body);
  return { key, legacy: key === legacy ? undefined : legacy };
}
