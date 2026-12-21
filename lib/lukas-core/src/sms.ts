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
