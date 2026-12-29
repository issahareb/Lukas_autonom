// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import type { Expression } from "@/lib/expression";

/** What Lukas does while he has the phone in his hands. */
export type PhoneAct = "type" | "read" | "laugh" | "look" | "think" | "photo";
export type PhoneBeat = { act: PhoneAct; ms: number };

export const phoneFaces: Record<PhoneAct, Expression> = { type: "neutral", read: "curious", laugh: "delighted", look: "neutral", think: "curious", photo: "wink" };
const length: Record<PhoneAct, [number, number]> = { type: [1500, 4200], read: [1200, 2800], laugh: [1900, 2600], look: [900, 3400], think: [1300, 2300], photo: [2300, 2900] };
const down: PhoneAct[] = ["type", "type", "read", "laugh"];
const up: PhoneAct[] = ["look", "look", "think", "photo"];

/**
 * One time with the phone, different every time. Nothing follows itself, he
 * looks up after two beats on the screen at the latest, laughs and takes a
 * picture once at most, and looks at you before he puts it away.
 */
export function phoneScript(random: () => number = Math.random): PhoneBeat[] {
  const beat = (act: PhoneAct): PhoneBeat => ({ act, ms: Math.round(length[act][0] + random() * (length[act][1] - length[act][0])) });
  const beats = [beat("type")];
  const total = 4 + Math.floor(random() * 4);
  let onScreen = 1;
  while (beats.length < total) {
    const last = beats[beats.length - 1].act, used = new Set(beats.map(b => b.act));
    const staysDown = onScreen > 0 && onScreen < 2 && random() < .55;
    const wantsDown = onScreen === 0 || staysDown;
    const choices = (wantsDown ? down : up).filter(act => act !== last && !((act === "laugh" || act === "photo") && used.has(act)));
    beats.push(beat(choices[Math.floor(random() * choices.length)]));
    onScreen = wantsDown ? onScreen + 1 : 0;
  }
  if (onScreen > 0) beats.push(beat("look"));
  return beats;
}

const calm = () => typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Now and then Lukas takes out his phone, never while something is going on.
 * He puts it away as soon as someone writes.
 */
export function usePhone(free: boolean): PhoneAct | null {
  const [act, setAct] = useState<PhoneAct | null>(null);
  useEffect(() => {
    if (!free || calm()) { setAct(null); return; }
    let timer = 0;
    const later = (run: () => void, ms: number) => { clearTimeout(timer); timer = window.setTimeout(run, ms); };
    const pause = (from: number, to: number) => { setAct(null); later(start, from + Math.random() * (to - from)); };
    const play = (beats: PhoneBeat[]) => {
      const [now, ...rest] = beats;
      if (!now) return pause(60_000, 160_000);
      setAct(now.act);
      later(() => play(rest), now.ms);
    };
    const start = () => document.hidden ? pause(20_000, 40_000) : play(phoneScript());
    const writes = (e: Event) => { if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) pause(45_000, 90_000); };
    pause(14_000, 26_000);
    document.addEventListener("input", writes);
    return () => { clearTimeout(timer); document.removeEventListener("input", writes); };
  }, [free]);
  return act;
}
