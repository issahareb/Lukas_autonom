// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** Recognize existing reports too. The server verifies the stored report before closing it. */
export function isDailyReport(message: { betreff: string; text: string }) {
  const date = /^Tagesbericht (\d{2}\.\d{2}\.\d{4})$/.exec(message.betreff)?.[1];
  return !!date && message.text.startsWith(`Tagesbericht für ${date}\n`)
    && message.text.endsWith("Erzeugt aus der Datenbank, ohne Modell. Details im Dashboard.");
}
