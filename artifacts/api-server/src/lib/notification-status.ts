// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const normalizeSubject = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function noticeIsStale(m: { createdAt: Date; geprueftAt?: Date | null }, nowValue = Date.now()): boolean {
  return nowValue - (m.geprueftAt ?? m.createdAt).getTime() > 7 * 86400000;
}

// Preserve the existing module API for consumers.
export { normalizeSubject as normalisiereBetreff };
export { noticeIsStale as meldungIstVeraltet };
