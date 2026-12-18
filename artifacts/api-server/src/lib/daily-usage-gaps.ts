// SPDX-License-Identifier: AGPL-3.0-only
// This module must not open a database when the model client is imported.
// An incomplete daily total can never establish there is still budget.
let gapDay = "";

export function isBillable(provider: string): boolean {
  return provider !== "local" || process.env.LUKAS_LOCAL_BILLABLE === "true";
}

export function noteUnmeasuredUsage(provider: string): void {
  if (isBillable(provider)) gapDay = new Date().toISOString().slice(0, 10);
}

export function hasUnmeasuredUsage(day: string): boolean {
  return gapDay === day;
}
