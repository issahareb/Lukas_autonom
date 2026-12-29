// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { localBaseUrl, providerAvailable, type LukasProvider, type ModelProfile, type ModelRoute } from "./model-router";
import { checkRoute } from "./route-policy";
import { isChatModel, latest, tier, version } from "./auto-selection";
import { rateFor } from "../usage/prices";

/*
 * The strongest models a person can allow for a hard task. No version is written down here: a family
 * (Astra, Fable, Opus ...) stands for its newest stable model in the live list of the connected
 * providers. When Opus 5.7 appears there, it replaces Opus 5.6 without an update of Lukas.
 */
const FAMILIES: Array<[family: string, pattern: RegExp]> = [
  ["astra", /(^|[^a-z])astra([^a-z]|$)/i],
  ["fable", /(^|[^a-z])fable([^a-z]|$)/i],
  ["mythos", /(^|[^a-z])mythos([^a-z]|$)/i],
  ["opus", /(^|[^a-z])opus([^a-z]|$)/i],
  ["gemini-carbon", /gemini.*(^|[^a-z])carbon([^a-z]|$)/i],
  ["gemini-ultra", /gemini.*(^|[^a-z])ultra([^a-z]|$)/i],
  ["gemini-deep-think", /gemini.*deep-?think/i],
];
export type FrontierModel = { spec: string; name: string; family: string; provider: LukasProvider };
export type FrontierOption = FrontierModel & {
  /** How many times the output price of the current model. Missing: one of the two prices is unknown. */
  factor?: number;
};
type Catalog = Array<{ id: LukasProvider; verbunden: boolean; modelle: Array<{ id: string; name?: string; ohneWerkzeuge?: true }> }>;

/** "gpt-6.3-astra" -> "GPT-6.3 Astra". A name the provider publishes wins. */
export function modelName(id: string, published?: string): string {
  if (published && published !== id) return published.replace(/^[^:]{2,30}:\s+/, "");
  const bare = id.split("/").pop()!.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "").replace(/(\d)-(?=\d{1,2}(?:-|$))/g, "$1.");
  const words = bare.split("-").map((word) => word === "gpt" ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1));
  return words[0] === "GPT" && words[1] ? ["GPT-" + words[1], ...words.slice(2)].join(" ") : words.join(" ");
}

/** Newest stable model of every frontier family, one entry per family across all providers. */
export function frontierModels(catalog: Catalog): FrontierModel[] {
  const found: FrontierModel[] = [];
  for (const provider of catalog) {
    if (!provider.verbunden) continue;
    const models = provider.modelle.filter((m) => m.id && !m.ohneWerkzeuge && isChatModel(m.id));
    const entry = (id: string, family: string): FrontierModel => ({
      spec: `${provider.id}:${id}`, name: modelName(id, models.find((m) => m.id === id)?.name), family, provider: provider.id,
    });
    let known = false;
    for (const [family, pattern] of FAMILIES) {
      const id = latest(models.map((m) => m.id).filter((m) => pattern.test(m.split("/").pop()!)));
      if (!id) continue;
      known = true;
      // The same family can come directly and through OpenRouter. The direct connection is first in the catalogue.
      if (!found.some((m) => m.family === family)) found.push(entry(id, family));
    }
    // A provider with none of these names still has a strongest model.
    const ids = models.map((m) => m.id);
    const strongest = known ? undefined : latest(ids.filter((m) => tier(m) === "premium")) ?? latest(ids.filter((m) => tier(m) === "gross"));
    if (strongest) found.push(entry(strongest, provider.id));
  }
  const rank = (family: string) => { const i = FAMILIES.findIndex(([name]) => name === family); return i < 0 ? FAMILIES.length : i; };
  return found.sort((a, b) => rank(a.family) - rank(b.family));
}

let current: readonly FrontierModel[] = [];
export function setFrontierModels(models: FrontierModel[]): void { current = Object.freeze([...models]); }
export function frontierModelsNow(): readonly FrontierModel[] { return current; }

export function frontierRoute(spec: string, profile: ModelProfile, reason: string): ModelRoute {
  const i = spec.indexOf(":");
  return { provider: spec.slice(0, i) as LukasProvider, model: spec.slice(i + 1), profile, reason };
}

/** Connected, and the operator's privacy rules let this kind of data go there. */
export function routePermitted(route: ModelRoute, category: string): boolean {
  if (!providerAvailable(route.provider)) return false;
  try {
    checkRoute(route, category, route.provider === "local" ? localBaseUrl() : undefined);
    return true;
  } catch { return false; }
}

function atLeast(model: string, minimum: number[]): boolean {
  const have = version(model);
  for (let i = 0; i < Math.max(have.length, minimum.length); i++) {
    const d = (have[i] ?? 0) - (minimum[i] ?? 0);
    if (d) return d > 0;
  }
  return true;
}

/**
 * What a person can choose from for this task. The provider already in use comes first: the task data
 * stays there. Empty when a frontier model is already at work or none is connected and permitted.
 */
export function frontierOptions(route: ModelRoute, category: string, only?: Record<string, number[]>): FrontierOption[] {
  const spec = `${route.provider}:${route.model}`;
  if (!only && current.some((m) => m.spec === spec)) return [];
  const base = rateFor(route);
  return current
    .filter((m) => !only || (Object.hasOwn(only, m.family) && atLeast(m.spec.slice(m.spec.indexOf(":") + 1), only[m.family])))
    .filter((m) => routePermitted(frontierRoute(m.spec, route.profile, ""), category))
    // Same size under another name is not a step up.
    .filter((m) => only || tier(m.spec) === "premium" || tier(route.model) !== "gross")
    .map((m) => {
      const own = rateFor(frontierRoute(m.spec, route.profile, ""));
      const factor = base.basis !== "fallback" && own.basis !== "fallback" && base.rate.output > 0
        ? Math.round(own.rate.output / base.rate.output * 10) / 10 : undefined;
      return factor === undefined ? m : { ...m, factor };
    })
    .sort((a, b) => Number(b.provider === route.provider) - Number(a.provider === route.provider));
}

const DEMAND = /\b(?:komplex\w*|gründlich\w*|ausführlich\w*|umfassend\w*|tiefgehend\w*|detaillierte?[rsn]?|strategie\w*|architektur\w*|gesamtkonzept|businessplan|gutachten|beweis\w*|migration\w*|migrier\w*|refactor\w*|von grund auf|complex|thorough\w*|in[- ]depth|comprehensive|architecture|strategy|from scratch|prove|proof|end[- ]to[- ]end)\b/gi;
const PRODUCT = /\b(?:programmier|entwickel|entwickl|bau|implementier|erstell|build|develop|implement|creat)\w*\b[^.!?\n]{0,90}\b(?:web-?app|app|plattform|platform|software|system|online-?shop|shop|anwendung|application|backend|compiler|engine)\b/i;
const EXPLICIT = /\b(?:(?:sehr |richtig |ziemlich |echt )?(?:schwere?|schwierige?|knifflige?)[rsn]? (?:aufgabe|problem|fall)|(?:hard|difficult|tricky) (?:task|problem)|(?:bestes?|beste[ns]?|stärkste[ns]?|staerkste[ns]?|best|strongest) (?:ki-?)?modell?|frontier|premium-?modell?)\b/i;

/**
 * Does the wording alone already describe a hard task? Deliberately strict: a card on every second
 * message would be clicked away unread. Everything else shows itself while working (escalation.ts).
 */
export function looksHard(text: string, profile: ModelProfile): boolean {
  if (EXPLICIT.test(text)) return true;
  if (!["code", "reasoning", "long_context"].includes(profile)) return false;
  const demands = new Set((text.match(DEMAND) ?? []).map((word) => word.toLowerCase().slice(0, 7))).size;
  const parts = (text.match(/^\s*(?:[-*•]|\d{1,2}[.)])\s+\S/gm) ?? []).length;
  const score = 1 + (demands ? 2 : 0) + (demands > 1 ? 1 : 0) + (PRODUCT.test(text) ? 2 : 0) +
    (parts >= 3 ? 1 : 0) + (text.length >= 400 ? 1 : 0) + (text.length >= 1500 ? 1 : 0);
  return score >= 4;
}
