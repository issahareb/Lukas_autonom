// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { selbststartGesperrt } from "./notstopp-zustand";
/**
 * Persistent pause for self-started work. Read at execution time as well as
 * scheduler startup; user-requested chat and telephone turns remain available.
 */
/** Nur die Konfiguration. Fuer Startentscheidungen: ein spaeter aufgehobener
 * Not-Stopp soll die Arbeiter nicht bis zum naechsten Neustart aushebeln. */
export function pauseKonfiguriert(): boolean {
  return (process.env.LUKAS_BACKGROUND_PAUSED ?? "false").trim().toLowerCase() === "true";
}
export const goalEventsKonfiguriert = () =>
  supervised() && process.env.LUKAS_GOAL_EVENTS_ONLY === "true";

export function backgroundPaused(): boolean {
  // Not-Stopp und gescheiterte Startpruefung halten selbst gestartete Arbeit ebenso an.
  return selbststartGesperrt() || (process.env.LUKAS_BACKGROUND_PAUSED ?? "false").trim().toLowerCase() === "true";
}

export const supervised = () => process.env.LUKAS_SUPERVISION === "true";

// An explicit event-only exception. Never affects unrelated workers or the old timer.
// Die Ausnahme gilt nie gegen Not-Stopp oder eine gescheiterte Startpruefung.
export const goalEventsOnly = () =>
  !selbststartGesperrt() && supervised() && process.env.LUKAS_GOAL_EVENTS_ONLY === "true";
