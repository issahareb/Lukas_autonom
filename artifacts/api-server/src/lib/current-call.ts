// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Current SIP sessions, separate from the last status persisted by a webhook. */
const sessions = new Map<string, string>();
export function recordPhoneSession(sessionId: string, contextId: string) {
  sessions.set(sessionId, contextId);
}
export function removePhoneSession(sessionId: string) {
  sessions.delete(sessionId);
}

export function currentCall<T extends {
  ergebnis: string; kontextId: string | null; createdAt: Date;
}>(call: T, nowValue = Date.now()): T {
  if (!["gewaehlt", "klingelt", "angenommen", "verbunden"].includes(call.ergebnis)) return call;
  if (call.kontextId && [...sessions.values()].includes(call.kontextId)) return call;
  // Dialling can precede the SIP session. Missing callbacks must not keep an
  // old attempt running forever. Absence of a session does not prove hangup.
  const alter = nowValue - call.createdAt.getTime();
  if (["gewaehlt", "klingelt"].includes(call.ergebnis) && alter >= 0 && alter < 120_000) return call;
  return { ...call, ergebnis: "unbekannt" };
}

// Preserve the existing module API for consumers.
export { recordPhoneSession as merkeTelefonSitzung };
export { removePhoneSession as entferneTelefonSitzung };
export { currentCall as aktuellerAnruf };
