// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-avatar.css";
import { useId, useRef, type CSSProperties } from "react";
import type { Expression } from "@/lib/expression";
import { useGaze } from "@/hooks/use-gaze";

export type LukasMood = "idle" | "listening" | "thinking" | "speaking";
/*
 * Static facial geometry stays visible during blinking, speech and reduced
 * motion. All mouths use the same path commands, so one can turn into another.
 */
const faces = {
  neutral:    { eyes: [1, 1], brows: "", mouth: "M34 52Q41 55 48 52Q41 55 34 52Z" },
  happy:      { eyes: [.8, .8], brows: "", mouth: "M32 50Q40 62 49 49Q42 53 32 50Z" },
  sad:        { eyes: [.78, .78], brows: "M24 33L34 29M46 29L56 33", mouth: "M34 56Q41 48 48 56Q41 48 34 56Z" },
  angry:      { eyes: [.58, .58], brows: "M24 30L35 35M45 35L56 30", mouth: "M34 55Q40 50 48 54Q40 50 34 55Z" },
  frustrated: { eyes: [.48, .72], brows: "M24 32L34 34M46 31L56 32", mouth: "M34 54Q39 51 48 53Q42 57 34 54Z" },
  surprised:  { eyes: [1.1, 1.1], brows: "M24 30Q29 26 34 29M46 29Q51 26 56 30", mouth: "M37 53.5Q41 45 45 53.5Q41 62 37 53.5Z" },
  curious:    { eyes: [.8, 1.05], brows: "M24 32L34 32M46 30Q51 25 56 29", mouth: "M35 53Q43 55 48 51Q43 55 35 53Z" },
  sleepy:     { eyes: [.2, .2], brows: "", mouth: "M37 54Q41 53 45 54Q41 53 37 54Z" },
  wink:       { eyes: [1, .13], brows: "M46 31Q51 28 55 31", mouth: "M32 50Q40 62 49 49Q42 53 32 50Z" },
  delighted:  { eyes: [.1, .1], brows: "", mouth: "M31 49Q40 65 50 49Q41 52 31 49Z", arcs: true },
} satisfies Record<Expression, { eyes: [number, number]; brows: string; mouth: string; arcs?: boolean }>;
const smiling = new Set<Expression>(["happy", "wink", "delighted"]);

type Props = {
  className?: string;
  mood?: LukasMood;
  expression?: Expression;
  /** Close-up: glass, light and depth, and eyes that follow the pointer. For sizes from about 80 px. */
  close?: boolean;
};

/** Live vector character: a small robot with ice-blue eyes, never a video or GIF. */
export function LukasAvatar({ className = "", mood = "idle", expression = "neutral", close = false }: Props) {
  const face = faces[expression];
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const paint = (name: string) => `url(#${id}${name})`;
  useGaze(ref, close);
  return (
    <span ref={ref} className={`lukas-avatar ${close ? "lukas-avatar--nah " : ""}${className}`} data-mood={mood} data-expression={expression} aria-hidden="true">
      <svg viewBox="0 0 80 80" fill="none" focusable="false">
        {close && <defs>
          <linearGradient id={`${id}shell`} x1="26" y1="14" x2="50" y2="70" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ffffff" /><stop offset=".55" stopColor="#f0efe8" /><stop offset="1" stopColor="#cfcec2" />
          </linearGradient>
          <linearGradient id={`${id}rim`} x1="40" y1="25" x2="40" y2="62" gradientUnits="userSpaceOnUse">
            <stop stopColor="#bdbcb0" /><stop offset="1" stopColor="#fbfbf7" />
          </linearGradient>
          <linearGradient id={`${id}visor`} x1="28" y1="26" x2="48" y2="62" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2b2e27" /><stop offset=".5" stopColor="#151713" /><stop offset="1" stopColor="#0a0b09" />
          </linearGradient>
          <linearGradient id={`${id}glass`} x1="22" y1="28" x2="44" y2="50" gradientUnits="userSpaceOnUse">
            <stop stopColor="#fff" stopOpacity=".2" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}ear`} x1="0" y1="35" x2="0" y2="53" gradientUnits="userSpaceOnUse">
            <stop stopColor="#c9c8bc" /><stop offset="1" stopColor="#86867a" />
          </linearGradient>
          <radialGradient id={`${id}glow`}><stop stopColor="var(--robot-accent)" stopOpacity=".5" /><stop offset="1" stopColor="var(--robot-accent)" stopOpacity="0" /></radialGradient>
          <radialGradient id={`${id}bulb`} cx=".35" cy=".3" r=".8"><stop stopColor="#f4f8ff" /><stop offset=".5" stopColor="var(--robot-accent)" /><stop offset="1" stopColor="color-mix(in srgb, var(--robot-accent) 62%, #16203a)" /></radialGradient>
          <clipPath id={`${id}clip`}><rect x="15" y="27" width="50" height="33" rx="14" /></clipPath>
        </defs>}
        <g className="lukas-head">
          <path d="M42 16 47 8" stroke={close ? "#98978b" : "#b4b3a8"} strokeWidth={close ? 2 : 3} strokeLinecap="round" />
          {close && <circle className="lukas-antenna" cx="48" cy="7" r="9" fill={paint("glow")} />}
          <circle className="lukas-antenna" cx="48" cy="7" r="4" fill={close ? paint("bulb") : "var(--robot-accent)"} />
          <rect x="4" y="35" width="8" height="18" rx="4" fill={close ? paint("ear") : "#aaa99d"} />
          <rect x="68" y="35" width="8" height="18" rx="4" fill={close ? paint("ear") : "#aaa99d"} />
          <rect x="9" y="17" width="62" height="51" rx={close ? 23 : 21} fill={close ? paint("shell") : "#e8e5dc"} />
          {close
            ? <><path d="M19 27c8-7 31-8 42-1" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".9" />
              <rect x="13.4" y="25.4" width="53.2" height="36.2" rx="15.6" fill={paint("rim")} /></>
            : <path d="M20 25c9-5 29-6 40 0" stroke="#fffef7" strokeWidth="2" strokeLinecap="round" />}
          <rect x="15" y="27" width="50" height="33" rx="14" fill={close ? paint("visor") : "#171917"} />
          <g clipPath={close ? paint("clip") : undefined}>
            <g className="lukas-blick">
              <g className="lukas-gaze" fill="var(--robot-accent)">
                {face.eyes.map((height, index) => (
                  <g key={index} transform={`translate(${index === 0 ? 29 : 51} 40)`}>
                    {close && <ellipse rx="12" ry="12" fill={paint("glow")} />}
                    {/* Eyes narrowed with joy. */}
                    <path className="lukas-freude" data-on={"arcs" in face || undefined} d="M-6.2 3.4Q0-7.4 6.2 3.4" fill="none" stroke="var(--robot-accent)" strokeWidth="3.6" strokeLinecap="round" />
                    <g className="lukas-lid" data-off={"arcs" in face || undefined} style={{ transform: `scaleY(${height})` }}>
                      <rect className="lukas-eye" x="-4.5" y="-6" width="9" height="12" rx="4.5" />
                      {close && height > .5 && <circle className="lukas-eye" cx="-1.4" cy="-2.6" r="1.3" fill="#f4f8ff" />}
                    </g>
                  </g>
                ))}
              </g>
              <g stroke="var(--robot-accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                {face.brows && <path key={face.brows} className="lukas-braue" d={face.brows} />}
                {mood !== "speaking" && <path className="lukas-mund" d={face.mouth} fill={smiling.has(expression) ? "var(--robot-accent)" : "none"} style={{ d: `path("${face.mouth}")` } as CSSProperties} />}
              </g>
              <ellipse className="lukas-mouth-speaking" cx="41" cy="53" rx="5" ry="3.5" fill="var(--robot-accent)" />
              <circle cx="22" cy="49" r={close ? 5 : 2} fill={close ? paint("glow") : "var(--robot-accent)"} opacity={close ? .6 : .25} />
              <circle cx="59" cy="49" r={close ? 5 : 2} fill={close ? paint("glow") : "var(--robot-accent)"} opacity={close ? .6 : .25} />
            </g>
            {close && <path className="lukas-glanz" d="M15 27h31C36 33 27 42 23 60H15Z" fill={paint("glass")} />}
          </g>
          {close
            ? <path d="M36 64.6h.1M40 64.6h.1M44 64.6h.1" stroke="#8d8c80" strokeWidth="1.6" strokeLinecap="round" />
            : <path d="M35 64h10" stroke="#aaa99d" strokeWidth="2" strokeLinecap="round" />}
        </g>
      </svg>
    </span>
  );
}
