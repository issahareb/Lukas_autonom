// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from "react";
import type { LukasMood } from "@/components/lukas-avatar";

/*
 * What Lukas is doing right now — for his face at the top of the sidebar. Several sources log in
 * here (the chat while a response is being made; the language session while being spoken). Each
 * source has a key so that one ending session does not erase the state of another.
 */
const sources = new Map<string, LukasMood>();
const listener = new Set<() => void>();
let currentMood: LukasMood = "idle";

const RANG: Record<LukasMood, number> = { idle: 0, thinking: 1, listening: 2, speaking: 3 };

function newValue() {
  let best: LukasMood = "idle";
  for (const m of sources.values()) if (RANG[m] > RANG[best]) best = m;
  if (best !== currentMood) { currentMood = best; listener.forEach((h) => h()); }
}

export function setLukasState(source: string, state: LukasMood | null) {
  if (!state || state === "idle") sources.delete(source);
  else sources.set(source, state);
  newValue();
}

export function useLukasState() {
  return useSyncExternalStore((h) => { listener.add(h); return () => listener.delete(h); }, () => currentMood, () => currentMood);
}

/** Reports a condition as long as the component holds it, and cleans up afterwards. */
export function useReportLukasState(source: string, state: LukasMood) {
  useEffect(() => {
    setLukasState(source, state);
    return () => setLukasState(source, null);
  }, [source, state]);
}

// Preserve the existing module API for consumers.
export { setLukasState as setzeLukasZustand };
export { useLukasState as useLukasZustand };
export { useReportLukasState as useMeldeLukasZustand };
