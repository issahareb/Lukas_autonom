// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** A restart or a language change does not invalidate older reports.
 * The server checks the stored title and body before closing a notice. */
export function isDailyReport(message: { betreff: string; text: string }) {
  const day = /^Daily report (\d{4}-\d{2}-\d{2})$/.exec(message.betreff)?.[1];
  if (day) return message.text.startsWith(`Daily report for ${day}\n`)
    && message.text.endsWith("Generated from database records without a model call. See the dashboard for details.");
  const date = /^Tagesbericht (\d{2}\.\d{2}\.\d{4})$/.exec(message.betreff)?.[1];
  return !!date && message.text.startsWith(`Tagesbericht für ${date}\n`)
    && message.text.endsWith("Erzeugt aus der Datenbank, ohne Modell. Details im Dashboard.");
}
