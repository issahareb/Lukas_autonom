// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { reactionTo, type Reaction } from "@/lib/reaction";

export type ShownReaction = { kind: Reaction; hearts: boolean; id: number };
const LASTS = 5200;
/** An insult always counts. Everything else keeps its distance, otherwise it wears off or annoys. */
const PAUSE = 75_000, HEARTS_PAUSE = 120_000;

export function useReaction() {
  const [shown, setShown] = useState<ShownReaction | null>(null);
  const last = useRef({ any: -Infinity, hearts: -Infinity });
  const react = useCallback((message: string) => {
    const kind = reactionTo(message);
    if (!kind) return;
    const now = Date.now();
    const hearts = kind === "love" && now - last.current.hearts >= HEARTS_PAUSE;
    if (kind !== "insult" && !hearts && now - last.current.any < PAUSE) return;
    last.current = { any: now, hearts: hearts ? now : last.current.hearts };
    setShown({ kind, hearts, id: now });
  }, []);
  const calm = useCallback(() => setShown(null), []);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(calm, LASTS);
    return () => clearTimeout(timer);
  }, [shown, calm]);
  return { reaction: shown, react, calm };
}
