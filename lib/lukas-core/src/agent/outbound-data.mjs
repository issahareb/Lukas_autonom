// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Inspect only the proposed payload, never server-injected authentication.
// Return a category only. No matches, field values or excerpts escape the scan.
const credentials = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/i,
  /\bBearer[ \t]+[A-Za-z0-9._~+/-]{16,}/i,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{24,}|sk_live_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16})/,
  /\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|password|passwort)["']?\s*[:=]\s*["']?[A-Za-z0-9._~+!/@-]{12,}/i,
  /\b(?:postgres(?:ql)?|mysql|redis|https?):\/\/[^/\s:@]+:[^/\s@]+@/i,
];
const credentialField = /^(?:api[_-]?key|client[_-]?secret|(?:access|refresh)[_-]?token|password|passwort|private[_-]?key)$/i;
const cardField = /^(?:pan|card[_-]?number|credit[_-]?card|kartennummer)$/i;

function validCard(digits) {
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0, double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    const n = Number(digits[i]) * (double ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
    double = !double;
  }
  return sum % 10 === 0;
}

function hasBankAccount(text) {
  // At most 34 alphanumeric characters per IBAN. Check candidate endings at
  // word boundaries so trailing prose does not become part of the account.
  for (const match of text.matchAll(/\b[A-Z]{2}\d{2}/gi)) {
    const prefix = match[0].toUpperCase();
    let value = "";
    for (let i = match.index + 4; i < text.length && value.length < 30; i++) {
      if (text[i] === " " || text[i] === "-") i++;
      if (i >= text.length || !/[A-Z0-9]/i.test(text[i])) break;
      value += text[i].toUpperCase();
      if (value.length < 11 || /[A-Z0-9]/i.test(text[i + 1] ?? "")) continue;
      let remainder = 0;
      for (const c of value + prefix)
        remainder = c <= "9" ? (remainder * 10 + Number(c)) % 97
          : (remainder * 100 + c.charCodeAt(0) - 55) % 97;
      if (remainder === 1) return true;
    }
  }
  return false;
}

function inspectText(text, field) {
  const cardContext = cardField.test(field) || /\b(?:card|visa|mastercard|kreditkarte|kartennummer)\b/i.test(text);
  if (credentials.some(pattern => pattern.test(text)) ||
      (credentialField.test(field) && text.trim() && !/^(?:\*+|\[redacted\])$/i.test(text.trim())))
    return "restricted";
  for (const [candidate] of text.matchAll(/\b\d(?:[ -]?\d){12,18}\b/g)) {
    const digits = candidate.replace(/[ -]/g,"");
    const paymentFormat = /^(?:4\d{15}|5[1-5]\d{14}|3[47]\d{13}|6011\d{12})$/.test(digits)
      || /^\d{4}(?:[ -]\d{4}){3}$/.test(candidate);
    if ((cardContext || paymentFormat) && validCard(digits)) return "restricted";
  }
  return hasBankAccount(text) ? "financial" : "ordinary";
}

export function guardConnectorData(input) {
  const result = classifyOutboundData(input);
  if (result === "restricted" || result === "uninspectable")
    throw Error("Transfer blocked. Remove credentials or payment card data before trying again.");
}

export function classifyOutboundData(input) {
  let remaining = 1_048_576, nodes = 0, result = "ordinary";
  function inspect(value, field, depth) {
    if (++nodes > 16384 || depth > 32) return "uninspectable";
    if (value === null || value === undefined || typeof value === "boolean") return;
    if (typeof value === "object") {
      for (const key of Object.keys(value)) {
        const denied = inspect(key, "", depth + 1) || inspect(value[key], key, depth + 1);
        if (denied) return denied;
      }
      return;
    }
    if (typeof value !== "string" && typeof value !== "number") return "uninspectable";
    const raw = String(value);
    remaining -= raw.length;
    if (remaining < 0) return "uninspectable";
    const text = raw.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g,"");
    const variants = [text];
    if (text.includes("+") || /%[a-f0-9]{2}/i.test(text)) {
      // Decode ASCII URL escapes, including when another escape is malformed.
      variants.push(text.replace(/\+/g," ").replace(/%([0-7][a-f0-9])/gi,
        (_, hex) => String.fromCharCode(parseInt(hex,16))));
    }
    for (const sample of variants) {
      const match = inspectText(sample, field);
      if (match === "restricted") return match;
      if (match === "financial") result = match;
    }
  }
  return inspect(input, "", 0) ?? result;
}
