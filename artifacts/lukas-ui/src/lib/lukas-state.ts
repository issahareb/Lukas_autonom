// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from "react";
import type { LukasMood } from "@/components/lukas-avatar";

/*
 * What Lukas is doing right now — for his face at the top of the sidebar. Several sources log in
 * here (the chat while a response is being made; the language session while being spoken). Each
 * source has a key so that one ending session does not erase the state of another.
 */
const quellen = new Map<string, LukasMood>();
const hoerer = new Set<() => void>();
let stand: LukasMood = "idle";

const RANG: Record<LukasMood, number> = { idle: 0, thinking: 1, listening: 2, speaking: 3 };

function neu() {
  let best: LukasMood = "idle";
  for (const m of quellen.values()) if (RANG[m] > RANG[best]) best = m;
  if (best !== stand) { stand = best; hoerer.forEach((h) => h()); }
}

export function setzeLukasZustand(quelle: string, zustand: LukasMood | null) {
  if (!zustand || zustand === "idle") quellen.delete(quelle);
  else quellen.set(quelle, zustand);
  neu();
}

export function useLukasZustand() {
  return useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => stand, () => stand);
}

/** Reports a condition as long as the component holds it, and cleans up afterwards. */
export function useMeldeLukasZustand(quelle: string, zustand: LukasMood) {
  useEffect(() => {
    setzeLukasZustand(quelle, zustand);
    return () => setzeLukasZustand(quelle, null);
  }, [quelle, zustand]);
}
