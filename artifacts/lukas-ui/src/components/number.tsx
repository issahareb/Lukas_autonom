// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t as translate } from "@/lib/i18n";
import { useEffect, useRef } from "react";
import { animate } from "framer-motion";

const quiet = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const standard = (n: number) => Math.round(n).toLocaleString(currentLocale());

/**
 * A number that counts up to its value — when 0 first appears, whenever it changes from the old
 * value — the text is right in the DOM (for screen readers, tests, and reduced motion) from the
 * start; only the display is running.
 */
export function AnimatedNumber({ wert: value, format = standard, className }: { wert: number; format?: (n: number) => string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const before = useRef<number | null>(null);
  useEffect(() => {
    const sourceValue = before.current ?? 0;
    before.current = value;
    if (quiet() || sourceValue === value || !el.current) return;
    const run = animate(sourceValue, value, {
      duration: Math.min(1.2, 0.5 + Math.log10(Math.abs(value - sourceValue) + 1) * 0.2),
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => { if (el.current) el.current.textContent = format(v); },
      onComplete: () => { if (el.current) el.current.textContent = format(value); },
    });
    return () => run.stop();
  }, [value, format]);
  return <span ref={el} className={className} data-zahl>{format(value)}</span>;
}

/** Short form for large numbers: 182,400 → “182 thousand” */
export const short = (n: number) =>
  n >= 1_000_000 ? translate("{v1}M", { v1: (n / 1_000_000).toLocaleString(currentLocale(), { maximumFractionDigits: 1 }) })
    : n >= 10_000 ? translate("{v1}K", { v1: Math.round(n / 1000).toLocaleString(currentLocale()) })
      : Math.round(n).toLocaleString(currentLocale());

// Preserve the existing module API for consumers.
export { AnimatedNumber as Zahl };
export { short as kurz };
