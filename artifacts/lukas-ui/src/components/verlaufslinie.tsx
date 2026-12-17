// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from "react";

/**
 * Eine kleine Verlaufslinie für Kacheln. Bewusst ohne Achsen: sie zeigt die
 * Richtung, nicht die Werte — die stehen groß daneben. Ganz rechts ist heute.
 */
export function Verlaufslinie({ werte, hoehe = 44, className = "", label }: { werte: number[]; hoehe?: number; className?: string; label?: string }) {
  const id = useId().replace(/:/g, "");
  const breite = 160;
  if (werte.length < 2) return null;
  const max = Math.max(...werte, 1);
  const min = Math.min(...werte, 0);
  const spanne = max - min || 1;
  const punkte = werte.map((w, i) => [
    (i / (werte.length - 1)) * breite,
    hoehe - 4 - ((w - min) / spanne) * (hoehe - 10),
  ] as const);
  const linie = punkte.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const flaeche = `${linie} L${breite} ${hoehe} L0 ${hoehe} Z`;
  return (
    <svg className={`verlaufslinie ${className}`} viewBox={`0 0 ${breite} ${hoehe}`} preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={`vl-${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={flaeche} fill={`url(#vl-${id})`} className="verlaufslinie-flaeche" />
      <path d={linie} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength={1} className="verlaufslinie-strich" />
    </svg>
  );
}
