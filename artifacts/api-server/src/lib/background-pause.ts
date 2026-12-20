// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { selbststartGesperrt as autoStartBlocked } from "./emergency-stop-state";
/**
 * Persistent pause for self-started work. Read at execution time as well as
 * scheduler startup; user-requested chat and telephone turns remain available.
 */
/**
 * Just the configuration. For start-up decisions: a later released emergency stop should not be used
 * to disable the workers until the next restart.
 */
function pauseConfigured(): boolean {
  return (process.env.LUKAS_BACKGROUND_PAUSED ?? "false").trim().toLowerCase() === "true";
}
const goalEventsConfigured = () =>
  supervised() && process.env.LUKAS_GOAL_EVENTS_ONLY === "true";

export function backgroundPaused(): boolean {
  // Emergency stop and failed start exam also stop self-started work.
  return autoStartBlocked() || (process.env.LUKAS_BACKGROUND_PAUSED ?? "false").trim().toLowerCase() === "true";
}

export const supervised = () => process.env.LUKAS_SUPERVISION === "true";

// Never affects unrelated workers or the old timer. The exception never applies against emergency
// stops or a failed start test.
export const goalEventsOnly = () =>
  !autoStartBlocked() && supervised() && process.env.LUKAS_GOAL_EVENTS_ONLY === "true";

// Preserve the existing module API for consumers.
export { pauseConfigured as pauseKonfiguriert };
export { goalEventsConfigured as goalEventsKonfiguriert };
