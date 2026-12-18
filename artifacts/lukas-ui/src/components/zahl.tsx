// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t as translate } from "@/lib/i18n";
import { useEffect, useRef } from "react";
import { animate } from "framer-motion";

const ruhig = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const standard = (n: number) => Math.round(n).toLocaleString(currentLocale());

/**
 * Eine Zahl, die zu ihrem Wert hochzählt — beim ersten Erscheinen von 0, bei
 * jeder Änderung vom alten Wert. Der Text steht von Anfang an richtig im DOM
 * (für Screenreader, Tests und reduzierte Bewegung); nur die Anzeige läuft.
 */
export function Zahl({ wert, format = standard, className }: { wert: number; format?: (n: number) => string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const vorher = useRef<number | null>(null);
  useEffect(() => {
    const von = vorher.current ?? 0;
    vorher.current = wert;
    if (ruhig() || von === wert || !el.current) return;
    const lauf = animate(von, wert, {
      duration: Math.min(1.2, 0.5 + Math.log10(Math.abs(wert - von) + 1) * 0.2),
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => { if (el.current) el.current.textContent = format(v); },
      onComplete: () => { if (el.current) el.current.textContent = format(wert); },
    });
    return () => lauf.stop();
  }, [wert, format]);
  return <span ref={el} className={className} data-zahl>{format(wert)}</span>;
}

/** Kurzform für große Zahlen: 182.400 → „182 Tsd.“ */
export const kurz = (n: number) =>
  n >= 1_000_000 ? translate("{v1} Mio.", { v1: (n / 1_000_000).toLocaleString(currentLocale(), { maximumFractionDigits: 1 }) })
    : n >= 10_000 ? translate("{v1} Tsd.", { v1: Math.round(n / 1000).toLocaleString(currentLocale()) })
      : Math.round(n).toLocaleString(currentLocale());
