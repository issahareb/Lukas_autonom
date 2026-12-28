// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export type Session = { key: string; code?: string };
export const store = "lukas.plan.session";
export const preference = "lukas.plan.automatic";
export const previous = "lukas.plan.observed";
export function readSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(store) || "null");
  } catch {
    return null;
  }
}

// Keep the guard independent of the key. Losing the connection must not
// silently move the next message onto a metered model.
export function planPreference() {
  try {
    return sessionStorage.getItem(preference);
  } catch {
    return null;
  }
}
export function localBriefing(input: string) {
  return /^\/(heute|today)(?:\s|$)/i.test(input.trim());
}
