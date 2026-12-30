// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Checks the App Store texts against the limits of App Store Connect: node apps/ios/scripts/store-texts.mjs
import { existsSync, readFileSync } from "node:fs";

const limits = { name: 30, subtitle: 30, promotional_text: 170, keywords: 100, description: 4000 };
const problems = [];
for (const language of ["de-DE", "en-US", "with-accounts/de-DE", "with-accounts/en-US"]) {
  const file = (field) => new URL(`../store/${language}/${field}.txt`, import.meta.url), read = (field) => readFileSync(file(field), "utf8").trim();
  for (const [field, limit] of Object.entries(limits)) {
    // The texts for accounts replace some of the others, not all.
    if (language.startsWith("with-") && !existsSync(file(field))) continue;
    const text = read(field), length = field === "keywords" ? Buffer.byteLength(text) : [...text].length;
    if (!length || length > limit) problems.push(`${language}/${field}: ${length} of ${limit}`);
    // Apple rejects prices and other platforms in these texts.
    if (/android|google play|€|\$/i.test(text)) problems.push(`${language}/${field}: names a price or another platform`);
  }
  if (!language.startsWith("with-")) for (const field of ["support_url", "privacy_url", "marketing_url"]) if (!read(field).startsWith("https://")) problems.push(`${language}/${field}: no https address`);
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("App Store texts fit.");
