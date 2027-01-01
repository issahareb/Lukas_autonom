// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Clapperboard, Globe, Mail, Phone, type LucideIcon } from "lucide-react";
import { pluginMarks } from "@/lib/plugin-icons";

const own: Record<string, LucideIcon> = { mail: Mail, phone: Phone, browser: Globe, motion: Clapperboard };

/** The sign of a service: its own shape on a light tile, or its first letter. Decoration, the name stands next to it. */
export function PluginIcon({ id, name }: { id: string; name: string }) {
  const Own = Object.hasOwn(own, id) ? own[id] : undefined;
  if (Own) return <span className="plugin-icon" data-own="true" aria-hidden="true"><Own /></span>;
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
