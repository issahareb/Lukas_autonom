// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What a browser plan amounts to: only looking, ordinary work on one website, or something the
 * person decides about every single time. No model is asked. In doubt it is the last one.
 * The browser service checks the same again at the element itself (services/browser/engine.mjs),
 * because a selector such as "#next" does not say what the button does.
 */

/** Money, contracts, deleting, sending in the person's name, sign-ins. Keep in step with DELICATE in engine.mjs. */
export const DELICATE = /(?<!ver|ein)kauf|abschlie(?:ß|ss)|bestell|bezahl|(?<!an)zahl(?:en|ung)|\bkasse\b|überweis|ueberweis|spende|abonn|\babo\b|\bbuch(?:en|e|ung)|reservier|vertrag|kostenpflichtig|budget|\bgebot|\bbuy\b|purchase|\border(?:s|ing)?\b|check-?out|\bpay|transfer|donat|subscri|\bbook(?:ing)?\b|\bcontract|\bbid\b|lösch|loesch|entfern|kündig|kuendig|stornier|widerruf|delete|remove|\bcancel|deactivat|absend|abschick|verschick|schicken|versend|\bsend|veröffentlich|veroeffentlich|publish|\bpost(?:en)?\b|\bteilen\b|\bshare\b|einreich|submit|unterschreib|\bsign\b|\bagb\b|\bterms\b|anmeld|einlogg|log-?\s?in\b|sign-?\s?(?:in|up)\b|registr|passwor|kennwor|acheter|commander|payer|comprar|pagar|acquista/iu;
/** Addresses that act by being opened. */
const ACTING_ADDRESS = /(?:^|[/?&=_-])(?:log-?out|abmeld|sign-?out|delete|remove|lösch|cancel|kündig|unsubscribe|confirm|bestätig|approve|pay|checkout|kasse|order|buy|purchase|transfer|subscribe|activate|add-to-cart|accept)/i;

type Step = Record<string, unknown> & { art?: unknown };
const KNOWN = new Set(["sitzung", "schritte", "vorhaben", "einzelfreigabe", "adresse", "zahlung", "publicRead"]);

function read(input: Record<string, unknown>) {
  const steps = input.schritte;
  if (!Array.isArray(steps) || !steps.length || steps.length > 40 || typeof input.sitzung !== "string" || !input.sitzung.trim()) return null;
  if (steps.some(step => !step || typeof step !== "object" || Array.isArray(step))) return null;
  if (Object.keys(input).some(key => !KNOWN.has(key)) || input.zahlung != null || input.einzelfreigabe === true) return null;
  // Nothing from the wallet or the vault. Those plans keep their own approval.
  if (JSON.stringify(steps).includes("{{")) return null;
  return { steps: steps as Step[], session: input.sitzung };
}

export function hostOf(address: unknown): string | null {
  if (typeof address !== "string" || address.length > 2048 || /\s/.test(address)) return null;
  try {
    const url = new URL(address);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !url.hostname.includes(".")) return null;
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch { return null; }
}
const readable = (address: unknown) => {
  try { return hostOf(address) !== null && !ACTING_ADDRESS.test(decodeURIComponent(new URL(String(address)).pathname + new URL(String(address)).search)); } catch { return false; }
};

/** Opening a page, scrolling and waiting. Nothing changes, so nobody is asked. */
export function onlyLooks(input: Record<string, unknown>): boolean {
  const plan = read(input);
  return !!plan && plan.steps.every(step => step.art === "warte" || step.art === "scrolle" || (step.art === "oeffne" && readable(step.url)));
}

export type BrowserScope = { sitzung: string; hosts: string[] };

/** Ordinary work: open, look, click and fill in, without any word that points to something delicate. */
export function ordinaryWork(input: Record<string, unknown>): BrowserScope | null {
  const plan = read(input);
  if (!plan) return null;
  const hosts = new Set<string>();
  for (const step of plan.steps) {
    switch (step.art) {
      case "warte": case "scrolle": break;
      case "oeffne": { const host = readable(step.url) ? hostOf(step.url) : null; if (!host) return null; hosts.add(host); break; }
      case "klicke": case "tippe": case "waehle": if (typeof step.wahl !== "string" || DELICATE.test(step.wahl)) return null; break;
      case "taste": break;
      default: return null; // Uploads, and whatever comes later.
    }
  }
  return { sitzung: plan.session, hosts: [...hosts] };
}

// Where a session stands right now. A click names no website, so the card and the permission ask here.
const pages = new Map<string, string>();
const pageKey = (conversationId: number, session: string) => `${conversationId}:${session}`;
export function notePage(conversationId: number | undefined, session: string, url: string | undefined) {
  const host = hostOf(url);
  if (!conversationId || !host) return;
  pages.delete(pageKey(conversationId, session));
  pages.set(pageKey(conversationId, session), host);
  if (pages.size > 500) pages.delete(pages.keys().next().value!);
}

/** The websites this plan works on, as far as they are known. */
export function planScope(input: Record<string, unknown>, conversationId: number | undefined): BrowserScope | null {
  const work = ordinaryWork(input);
  if (!work || !conversationId) return null;
  const first = (input.schritte as Step[])[0], now = pages.get(pageKey(conversationId, work.sitzung));
  const hosts = [...new Set([...(now && first.art !== "oeffne" ? [now] : []), ...work.hosts])];
  return hosts.length ? { sitzung: work.sitzung, hosts } : null;
}

export const sameSite = (host: string, hosts: readonly string[]) => hosts.some(own => host === own || host.endsWith("." + own));

export function fitsScope(input: Record<string, unknown>, scope: BrowserScope): boolean {
  const work = ordinaryWork(input);
  return !!work && !!scope.hosts.length && work.sitzung === scope.sitzung && work.hosts.every(host => sameSite(host, scope.hosts));
}

export const scopeText = (scope: BrowserScope) => "browser:" + JSON.stringify({ sitzung: scope.sitzung, hosts: scope.hosts });
export function scopeFrom(text: string | null): BrowserScope | null {
  if (!text?.startsWith("browser:")) return null;
  try {
    const scope = JSON.parse(text.slice(8)) as BrowserScope;
    return typeof scope.sitzung === "string" && Array.isArray(scope.hosts) && scope.hosts.every(host => typeof host === "string") ? scope : null;
  } catch { return null; }
}

/** The age a person states about themselves in this very message. "Over 18" counts as 18. */
export function statedAge(said: string | undefined): number | null {
  if (!said || said.length > 500 || /\b(?:nicht|noch\s+keine|kein|unter|under|below|not|isn['’]?t|falls|wenn|if)\b/i.test(said)) return null;
  const found = /\b(?:ich\s+)?bin\s+(?:schon\s+|doch\s+)?(\d{2,3})\b(?!\s*(?:€|%|cm|kg|km|min))|\b(?:i\s+am|i['’]?m)\s+(\d{2,3})\b(?!\s*(?:%|cm|kg|km|min))/i.exec(said);
  const age = Number(found?.[1] ?? found?.[2] ?? 0);
  if (age >= 18 && age <= 120) return age;
  if (found) return null;
  return /(?<!\p{L})(?:über|ueber|over|ü)\s*18\b|\bvollj(?:ä|ae)hrig\b|\bof (?:legal )?age\b/iu.test(said) ? 18 : null;
}

/** "Press yes, I'm 25": one click on a shop's plain age question, answered with what the person just said. */
export function answersAge(input: Record<string, unknown>, said: string | undefined): number | null {
  const age = statedAge(said), plan = age === null ? null : read(input);
  // The button of such a question is often just called "submit" in the page. Its real words are checked there.
  if (!plan || !ordinaryWork({ ...input, schritte: plan.steps.map(step => step.art === "klicke" ? { ...step, wahl: String(step.wahl ?? "").replace(/submit/gi, "") } : step) })) return null;
  const others = plan.steps.filter(step => step.art !== "klicke");
  return plan.steps.length - others.length === 1 && others.every(step => ["warte", "scrolle", "oeffne"].includes(String(step.art))) ? age : null;
}

/** What the browser service has to check while it works without a card of its own. */
export type BrowserGuard = { art: "sitzung"; hosts: string[] } | { art: "alter"; alter: number };
