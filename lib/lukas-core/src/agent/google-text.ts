// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * What may go to Google when a person searches there themselves. The text is all that leaves: no
 * conversation, no attachment. It is looked at once more for what gets in by accident, because the
 * field starts with a message that was meant for Lukas. The app has the same rules in GoogleText.swift,
 * and both are tried with the same list, google-text.cases.json.
 */
export type GoogleProblem = "empty" | "long" | "secret" | "internal";
export const GOOGLE_TEXT_MOST = 300;

/** Keys of well-known services, private keys, signed tokens, and a password that is written out. */
const SECRET = /\b(?:sk|pk|rk)[-_][\w-]{16,}|\bgh[a-z]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[a-z]-[\w-]{10,}|\bAIza[\w-]{30,}|\bA[KS]IA[A-Z0-9]{16}\b|\beyJ[\w-]{8,}\.[\w-]{8,}\.|-----BEGIN |\bBearer\s+[\w.~+/-]{16,}|\b(?:passwor[dt]|kennwort|passwd|api[-_ ]?key|secret|token)\s*[:=]\s*\S+/i;
/** A long word of letters and digits is a key far more often than something to search for. */
const LONG_WORD = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}/;
const INTERNAL = /\blocalhost\b|\b(?:127|10)(?:\.\d{1,3}){3}\b|\b192\.168(?:\.\d{1,3}){2}\b|\b172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}\b|\b169\.254(?:\.\d{1,3}){2}\b|\[(?:::1|f[cd][0-9a-f]{2}:|fe80:)|(?:^|[\s/@.])[a-z0-9-]+\.(?:local|internal|intranet|lan|corp|home\.arpa)\b|\bhttps?:\/\/(?:[^\s/@]+@|[a-z0-9-]+(?:[:/\s]|$))/i;

export const googleText = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `own`: the address Lukas runs at. Nobody outside needs to know it. */
export function googleProblem(text: string, own = ""): GoogleProblem | undefined {
  const clean = googleText(text);
  if (!clean) return "empty";
  if (SECRET.test(clean) || LONG_WORD.test(clean)) return "secret";
  if (INTERNAL.test(clean) || (own && clean.toLowerCase().includes(own.toLowerCase()))) return "internal";
  if ([...clean].length > GOOGLE_TEXT_MOST) return "long";
  return undefined;
}

export function googleAddress(text: string): string {
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", googleText(text));
  return url.href;
}
