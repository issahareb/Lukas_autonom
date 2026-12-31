// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** What a helper is put together from. Lukas is not among them: his head stays his own. */
export const SHELLS = ["ball", "monitor", "dome", "hexagon", "capsule", "wide", "bucket", "egg"] as const;
export const EYES = ["dots", "squares", "bars", "lens", "glasses", "arcs", "half", "scan", "prompt", "chart"] as const;
export const TOPS = ["ball", "twin", "bulb", "propeller", "dish", "crest", "helmet", "pencil", "lamp", "none"] as const;
export const SIDES = ["knobs", "discs", "headphones", "bolts", "fins", "none"] as const;
export const MOUTHS = ["smile", "line", "grille", "round", "leds", "moustache", "slot"] as const;
export const COATS = ["#f4f2ea", "#d9dde3", "#e7d3ae", "#b9c4d6", "#c9d8c5", "#e6c3b4", "#7d8696", "#515a6e"] as const;

export type AgentLook = {
  shell: typeof SHELLS[number]; eyes: typeof EYES[number]; top: typeof TOPS[number];
  side: typeof SIDES[number]; mouth: typeof MOUTHS[number]; coat: string;
};

/** The basic roles wear what fits their work. */
const ROLES: Record<string, AgentLook> = {
  ideenpruefer:  { shell: "egg", eyes: "half", top: "bulb", side: "bolts", mouth: "line", coat: "#f4f2ea" },
  rechercheur:   { shell: "ball", eyes: "glasses", top: "dish", side: "discs", mouth: "smile", coat: "#e7d3ae" },
  scraper:       { shell: "bucket", eyes: "squares", top: "twin", side: "fins", mouth: "slot", coat: "#c9d8c5" },
  fehleranalyst: { shell: "capsule", eyes: "lens", top: "lamp", side: "knobs", mouth: "round", coat: "#e6c3b4" },
  coder:         { shell: "monitor", eyes: "prompt", top: "ball", side: "none", mouth: "leds", coat: "#d9dde3" },
  code_reviewer: { shell: "hexagon", eyes: "bars", top: "crest", side: "bolts", mouth: "grille", coat: "#7d8696" },
  macher:        { shell: "dome", eyes: "dots", top: "helmet", side: "headphones", mouth: "smile", coat: "#b9c4d6" },
  analyst:       { shell: "wide", eyes: "chart", top: "twin", side: "discs", mouth: "line", coat: "#515a6e" },
  texter:        { shell: "monitor", eyes: "arcs", top: "pencil", side: "discs", mouth: "moustache", coat: "#f4f2ea" },
};

/** The same name always gives the same helper, in the dashboard and in the app. */
export function agentLook(id: string): AgentLook {
  if (Object.hasOwn(ROLES, id)) return ROLES[id];
  let state = 2166136261;
  for (const sign of id) state = Math.imul(state ^ sign.codePointAt(0)!, 16777619);
  const next = <T,>(list: readonly T[]): T => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) ^ Math.imul(state ^ (state >>> 13), 3266489909);
    return list[(state >>> 0) % list.length];
  };
  return { shell: next(SHELLS), eyes: next(EYES), top: next(TOPS), side: next(SIDES), mouth: next(MOUTHS), coat: next(COATS) };
}

/** How the server names a new agent, so that his look stays the same after saving. */
export const agentId = (name: string) => name.toLowerCase()
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "agent";
