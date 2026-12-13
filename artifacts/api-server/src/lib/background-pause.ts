/**
 * Persistent pause for self-started work. Read at execution time as well as
 * scheduler startup; user-requested chat and telephone turns remain available.
 */
export function backgroundPaused(): boolean {
  return (process.env.LUKAS_BACKGROUND_PAUSED ?? "false").trim().toLowerCase() === "true";
}

export const supervised = () => process.env.LUKAS_SUPERVISION === "true";

// An explicit event-only exception. Never affects unrelated workers or the old timer.
export const goalEventsOnly = () =>
  supervised() && process.env.LUKAS_GOAL_EVENTS_ONLY === "true";
