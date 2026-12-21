// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from "react";

/**
 * A little line for tiles. Consciously without axes: it shows the direction, not the values —
 * they're big off. Right on today.
 */
export function HistoryLine({ werte: values, hoehe: height = 44, className = "", label }: { werte: number[]; hoehe?: number; className?: string; label?: string }) {
  const id = useId().replace(/:/g, "");
  const width = 160;
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const points = values.map((w, i) => [
    (i / (values.length - 1)) * width,
    height - 4 - ((w - min) / range) * (height - 10),
  ] as const);
  const line = points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const surface = `${line} L${width} ${height} L0 ${height} Z`;
  return (
    <svg className={`verlaufslinie ${className}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={`vl-${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={surface} fill={`url(#vl-${id})`} className="verlaufslinie-flaeche" />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength={1} className="verlaufslinie-strich" />
    </svg>
  );
}

// Preserve the existing module API for consumers.
export { HistoryLine as Verlaufslinie };
