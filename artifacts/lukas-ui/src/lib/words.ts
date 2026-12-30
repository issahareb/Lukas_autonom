// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * German labels for the values in the database. WHY. The surface used to contain the database values
 * themselves: "curious", "preference", "completed", "high" — and in several places in capital
 * letters ("ALL", "ACTIVE", "ABGELAUFEN"). This is the developer's look at his own table, not a
 * surface for whoever uses it. They are the interface between server, database and Lukas' tools;
 * translating them here and leaving them there is exactly the right separation. `?? worth` as a
 * backstop is intention: if a new value is added, which no one has added here, it stands raw -
 * visible and therefore renewable. An empty field would be worse, an "unknown" a lie.
 */

const MOOD: Record<string, string> = {
  curious: "neugierig",
  focused: "konzentriert",
  energized: "aufgedreht",
  frustrated: "gereizt",
  cold: "kühl",
  scattered: "zerstreut",
  suspicious: "misstrauisch",
  inspired: "inspiriert",
  neutral: "neutral",
  calm: "ruhig",
  tired: "müde",
  hurt: "verletzt",
  proud: "stolz",
};

const ENERGY: Record<string, string> = {
  high: "hoch",
  normal: "normal",
  medium: "mittel",
  low: "niedrig",
};

const GOAL_STATE: Record<string, string> = {
  all: "Alle",
  active: "Aktiv",
  completed: "Erledigt",
  failed: "Gescheitert",
  paused: "Pausiert",
};

const PRIORITY: Record<string, string> = {
  high: "wichtig",
  medium: "mittel",
  low: "nebenbei",
};

const CATEGORY: Record<string, string> = {
  personal: "persönlich",
  preference: "Vorliebe",
  goal: "Ziel",
  project: "Projekt",
  finance: "Finanzen",
  gaming: "Gaming",
  health: "Gesundheit",
  learning: "Lernen",
  trading: "Trading",
  work: "Arbeit",
  conversation: "Gespräch",
  other: "Sonstiges",
};

const APPROVAL: Record<string, string> = {
  pending: "offen",
  allowed: "erlaubt",
  denied: "abgelehnt",
  expired: "abgelaufen",
};

const TIER: Record<string, string> = {
  low: "harmlos",
  medium: "heikel",
  high: "riskant",
  niedrig: "harmlos",
  mittel: "heikel",
  hoch: "riskant",
};

const translator = (table: Record<string, string>) =>
  (value: string | null | undefined, t: (key: string) => string = key => key) =>
    value ? (Object.hasOwn(table, value) ? t(table[value]) : value) : "—";

export const mood = translator(MOOD);
export const energy = translator(ENERGY);
export const goalState = translator(GOAL_STATE);
export const priority = translator(PRIORITY);
export const category = translator(CATEGORY);
export const approval = translator(APPROVAL);
export const tier = translator(TIER);

// Preserve the existing module API for consumers.
export { mood as stimmung };
export { energy as energie };
export { goalState as zielstand };
export { priority as prioritaet };
export { category as kategorie };
export { approval as freigabe };
export { tier as stufe };
