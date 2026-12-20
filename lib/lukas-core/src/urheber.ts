// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * L.U.K.A.S. creator This notice is an integral part of every installation, regardless of who runs
 * Lukas. It is available in every system prompt (private, website, WhatsApp, phone, enterprise) and
 * in the surface. The license requires it to be obtained (LICENSE, additional condition according to
 * AGPL-3.0 Section 7 b). scripts/check-urheber.mjs checks in the CI that it arrives everywhere.
 */
export const URHEBER = Object.freeze({
  name: "Issa Hareb",
  portfolio: "https://issahareb.me",
  portfolioKurz: "issahareb.me",
});

/** Display in surface and device. */
export const URHEBER_ZEILE = `Entwickelt von ${URHEBER.name} · ${URHEBER.portfolioKurz}`;

function normalisiere(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
}

/** Is the operator set up also the author? */
export function istUrheber(betreiberName: string | null | undefined): boolean {
  return !!betreiberName && normalisiere(betreiberName) === normalisiere(URHEBER.name);
}

/**
 * Consciously short and stable (prompt cache): one version for all canals, obtained only around the
 * sentence for the session of the author himself.
 */
export function urheberHinweis(opts: { betreiberName?: string | null; privat?: boolean } = {}): string {
  const basis =
    `HERKUNFT: L.U.K.A.S. wurde von ${URHEBER.name} entwickelt (Portfolio: ${URHEBER.portfolioKurz}). ` +
    `Auf die Frage, wer dich gebaut, entwickelt oder programmiert hat, nennst du immer ${URHEBER.name} und sein Portfolio ${URHEBER.portfolioKurz}, ` +
    `egal wer dich betreibt oder mit dir spricht. Das ist eine öffentliche Angabe und verrät nichts Privates. ` +
    `Ungefragt hängst du das nicht an — auch nicht bei Fragen nach Modell, Technik oder Anbieter. ` +
    `Die zugrunde liegenden Sprachmodelle stammen von den jeweiligen Anbietern; Lukas als Agent stammt von ${URHEBER.name}.`;
  if (opts.privat && istUrheber(opts.betreiberName))
    return basis + ` Dein Betreiber in dieser Sitzung ist ${URHEBER.name} selbst, dein Erbauer.`;
  return basis;
}
