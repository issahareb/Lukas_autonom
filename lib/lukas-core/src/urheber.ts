// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Urheber von L.U.K.A.S.
 *
 * Dieser Hinweis ist fester Bestandteil jeder Installation, unabhaengig davon,
 * wer Lukas betreibt. Er steht in jedem Systemprompt (privat, Website,
 * WhatsApp, Telefon, Enterprise) und in der Oberflaeche. Die Lizenz verlangt,
 * ihn zu erhalten (LICENSE, Zusatzbedingung nach AGPL-3.0 Abschnitt 7 b).
 * scripts/check-urheber.mjs prueft in der CI, dass er ueberall ankommt.
 */
export const URHEBER = Object.freeze({
  name: "Issa Hareb",
  portfolio: "https://issahareb.me",
  portfolioKurz: "issahareb.me",
});

/** Anzeige in Oberflaeche und Einrichtung. */
export const URHEBER_ZEILE = `Entwickelt von ${URHEBER.name} · ${URHEBER.portfolioKurz}`;

function normalisiere(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
}

/** Ist der eingerichtete Betreiber zugleich der Urheber? */
export function istUrheber(betreiberName: string | null | undefined): boolean {
  return !!betreiberName && normalisiere(betreiberName) === normalisiere(URHEBER.name);
}

/**
 * Prompt-Baustein. Bewusst kurz und stabil (Prompt-Cache): eine Fassung fuer
 * alle Kanaele, ergaenzt nur um den Satz fuer die Sitzung des Urhebers selbst.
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
