// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from "react";
import { pluginMarks } from "@/lib/plugin-icons";

const colors = {
  phone: ["#6be8a3", "#00844e"],
  browser: ["#5bd9fb", "#2145cb"],
  mail: ["#ffb360", "#e63d39"],
  motion: ["#ac96ff", "#5e36cd"],
} as const;

function BuiltInMark({ id }: { id: keyof typeof colors }) {
  const gradient = useId().replace(/:/g, "");
  const [light, dark] = colors[id];
  return <span className="plugin-icon" aria-hidden="true" style={{ background: "transparent", border: 0, padding: 0 }}>
    <svg viewBox="0 0 48 48" style={{ width: "100%", height: "100%" }} fill="none">
      <defs>
        <linearGradient id={gradient} x1="0" x2=".35" y1="0" y2="1">
          <stop stopColor={light}/><stop offset="1" stopColor={dark}/>
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="13" fill={`url(#${gradient})`}/>
      <rect x="2" y="2" width="44" height="44" rx="12" stroke="white" strokeOpacity=".24"/>
      {id === "phone" && <>
        <path fill="white" d="M12 12q4-3 6 0l3 6q.7 1.7-1 3l-2 2q2.5 5 7 7l2-2q1.5-1.6 3.3-.7l5.5 3q3.5 2-.4 6c-6.8 6.7-30.7-17.5-23.4-24.3Z"/>
        <path d="M26 11a11 11 0 0 1 11 11m-11-6a6 6 0 0 1 6 6" stroke="white" strokeWidth="2.4" strokeLinecap="round"/>
      </>}
      {id === "browser" && <>
        <circle cx="24" cy="24" r="15.5" stroke="white" strokeWidth="2" fill="#133781" fillOpacity=".2"/>
        <path d="M24 11v2m0 22v2M11 24h2m22 0h2" stroke="white" strokeWidth="2" strokeLinecap="round"/>
        <path d="m33 14-5 14-8-8Z" fill="#ff7059"/><path d="m15 34 5-14 8 8Z" fill="white"/>
        <circle cx="24" cy="24" r="2" fill="#133781"/>
      </>}
      {id === "mail" && <>
        <rect x="8" y="14" width="32" height="23" rx="4" fill="#992121" opacity=".23"/>
        <rect x="8" y="12" width="32" height="23" rx="4" fill="#fff3e5"/>
        <path d="m9 33 12-10h6l12 10q-.6 2-4 2H13q-3 0-4-2Z" fill="white"/>
        <path d="m8 16 13 10q3 2 6 0l13-10" stroke="#f38253" strokeWidth="2.2"/>
        <path d="M9 14q1-2 4-2h22q3 0 4 2L26 24q-2 1.5-4 0Z" fill="white"/>
      </>}
      {id === "motion" && <>
        <rect x="9" y="16" width="30" height="21" rx="4" fill="#fff" fillOpacity=".94"/>
        <path d="M9 15 37 9" stroke="white" strokeWidth="5" strokeLinecap="round"/>
        <path d="m21 21 9 5-9 6Z" fill={dark}/>
      </>}
    </svg>
  </span>;
}

/** The sign of a service: its own shape on a light tile, or its first letter. Decoration, the name stands next to it. */
export function PluginIcon({ id, name }: { id: string; name: string }) {
  if (Object.hasOwn(colors, id)) return <BuiltInMark id={id as keyof typeof colors} />;
  const mark = Object.hasOwn(pluginMarks, id) ? pluginMarks[id] : undefined;
  if (!mark) return (
    <span className="plugin-icon" data-letter="true" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
  if ("src" in mark) return (
    <span className="plugin-icon" aria-hidden="true"><img src={mark.src} alt="" /></span>
  );
  return (
    <span className="plugin-icon" aria-hidden="true" style={mark.ink ? { background: mark.color, color: mark.ink } : { color: mark.color }}>
      <svg viewBox="0 0 24 24" fill="currentColor"><path d={mark.path} fillRule={mark.evenOdd ? "evenodd" : undefined} /></svg>
    </span>
  );
}
