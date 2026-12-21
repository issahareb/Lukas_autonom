// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { authorMessages as localizedCopy } from "./locales/de.ts";
import { authorMessages as english } from "./locales/en.ts";
/**
 * L.U.K.A.S. creator This notice is an integral part of every installation, regardless of who runs
 * Lukas. It is available in every system prompt (private, website, WhatsApp, phone, enterprise) and
 * in the surface. The license requires it to be obtained (LICENSE, additional condition according to
 * AGPL-3.0 Section 7 b). scripts/check-author.mjs checks in the CI that it arrives everywhere.
 */
export const AUTHOR = Object.freeze({
  name: "Issa Hareb",
  portfolio: "https://issahareb.me",
  portfolioKurz: "issahareb.me",
});

/** Display in surface and device. */
export const AUTHOR_LINE = localizedCopy.developed(`${AUTHOR.name}`, `${AUTHOR.portfolioKurz}`);

function normalizeForAgent(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
}

/** Is the operator set up also the author? */
export function isAuthor(operatorName: string | null | undefined): boolean {
  return !!operatorName && normalizeForAgent(operatorName) === normalizeForAgent(AUTHOR.name);
}

/**
 * Consciously short and stable (prompt cache): one version for all canals, obtained only around the
 * sentence for the session of the author himself.
 */
export function authorHint(opts: { betreiberName?: string | null; privat?: boolean; language?: "en" | "de" } = {}): string {
  const copy = opts.language === "en" ? english : localizedCopy;
  const basis =
    copy.basisAuthorHintLUKSWas(`${AUTHOR.name}`, `${AUTHOR.portfolioKurz}`) +
    copy.basisAuthorHintWhenAskedWhoBuiltDeveloped(`${AUTHOR.name}`, `${AUTHOR.portfolioKurz}`) +
    copy.basisAuthorHintSPublicStatementSNot +
    copy.basisAuthorHintDonTAttachUnaskedNot +
    copy.basisAuthorHintUnderlyingLanguageModelsAreRespective(`${AUTHOR.name}`);
  if (opts.privat && isAuthor(opts.betreiberName))
    return basis + copy.authorHintOperatorSessionItselfBuilder(`${AUTHOR.name}`);
  return basis;
}

// Preserve the existing module API for consumers.
export { AUTHOR as URHEBER };
export { AUTHOR_LINE as URHEBER_ZEILE };
export { isAuthor as istUrheber };
export { authorHint as urheberHinweis };
