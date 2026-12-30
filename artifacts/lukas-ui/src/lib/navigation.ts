// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Globe, Store, CodeXml, House, UsersRound, MessageSquare, Phone, PhoneIncoming, Network, Brain, Target, BookOpen, Film, Inbox, Lightbulb, ShieldCheck, Plug, BarChart3, Wallet, AlertTriangle, Layers, Settings2, GraduationCap, Building2, SlidersHorizontal } from "lucide-react";

/*
 * Each side belongs to exactly one area, the sidebar shows areas, the side head shows the sides of
 * the area as a switch, so nothing is double: on the left WO, on top WHAT VIEW.
 */
export const navigation = [
  { href: "/", label: "Übersicht", icon: House, group: "Arbeitsraum", bereich: "start", tone: "mint" },
  { href: "/chat", label: "Chat", icon: MessageSquare, group: "Arbeitsraum", bereich: "chat", tone: "mint" },
  { href: "/telefon", label: "Telefon", icon: Phone, group: "Arbeitsraum", bereich: "telefon", tone: "cyan", kurz: "Gespräche" },
  { href: "/telefonanfragen", label: "Telefonanfragen", icon: PhoneIncoming, group: "Arbeitsraum", bereich: "telefon", tone: "cyan", kurz: "Anfragen" },
  { href: "/approvals", label: "Freigaben", icon: ShieldCheck, group: "Entscheidungen", bereich: "posteingang", tone: "amber" },
  { href: "/meldungen", label: "Meldungen", icon: Inbox, group: "Entscheidungen", bereich: "posteingang", tone: "amber" },
  { href: "/proposals", label: "Vorschläge", icon: Lightbulb, group: "Entscheidungen", bereich: "posteingang", tone: "amber" },
  { href: "/goals", label: "Ziele", icon: Target, group: "Arbeitsraum", bereich: "ziele", tone: "mint" },
  { href: "/agents", label: "Agenten", icon: UsersRound, group: "Arbeitsraum", bereich: "agenten", tone: "violet" },
  { href: "/studio", label: "Studio", icon: Film, group: "Arbeitsraum", bereich: "studio", tone: "rose" },
  { href: "/development", label: "Entwicklung", icon: CodeXml, group: "Arbeitsraum", bereich: "studio", tone: "mint" },
  { href: "/gehirn", label: "Gehirn", icon: Network, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/memory", label: "Gedächtnis", icon: Brain, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/diary", label: "Tagebuch", icon: BookOpen, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/skills", label: "Skills", icon: GraduationCap, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/firmenwissen", label: "Firmenwissen", icon: Building2, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/kennzahlen", label: "Kennzahlen", icon: BarChart3, group: "System", bereich: "system", tone: "mint" },
  { href: "/websites", label: "Websites", icon: Globe, group: "System", bereich: "system", tone: "mint" },
  { href: "/plugins", label: "Plugins", icon: Store, group: "System", bereich: "system", tone: "mint" },
  { href: "/mcp", label: "Verbindungen", icon: Plug, group: "System", bereich: "system", tone: "cyan" },
  { href: "/wallet", label: "Wallet", icon: Wallet, group: "System", bereich: "system", tone: "cyan" },
  { href: "/diagnostics", label: "Diagnose", icon: AlertTriangle, group: "System", bereich: "system", tone: "cyan" },
  { href: "/einstellungen", label: "Einstellungen", icon: SlidersHorizontal, group: "System", bereich: "system", tone: "cyan" },
] as const;

export type Page = (typeof navigation)[number];
export type AreaId = Page["bereich"];

export const areas = [
  { id: "start", label: "Übersicht", icon: House, start: "/" },
  { id: "chat", label: "Chat", icon: MessageSquare, start: "/chat" },
  { id: "posteingang", label: "Posteingang", icon: Inbox, start: "/approvals" },
  { id: "telefon", label: "Telefon", icon: Phone, start: "/telefon" },
  { id: "ziele", label: "Ziele", icon: Target, start: "/goals" },
  { id: "agenten", label: "Agenten", icon: UsersRound, start: "/agents" },
  { id: "studio", label: "Studio", icon: Film, start: "/studio" },
  { id: "wissen", label: "Wissen", icon: Layers, start: "/gehirn" },
  { id: "system", label: "System", icon: Settings2, start: "/kennzahlen" },
] as const satisfies readonly { id: AreaId; label: string; icon: unknown; start: string }[];

export const navigationGroups = ["Arbeitsraum", "Wissen", "Entscheidungen", "System"] as const;

export const pageFor = (path: string) => navigation.find((n) => n.href === path);
export const areaFor = (path: string) => areas.find((b) => b.id === pageFor(path)?.bereich);
export const pagesInArea = (id: AreaId) => navigation.filter((n) => n.bereich === id);

export function indexInArea(path: string) {
  const page = pageFor(path);
  if (!page) return null;
  return { bereich: page.bereich, index: pagesInArea(page.bereich).findIndex((n) => n.href === path) };
}

/** Lower bar on a phone: Lukas on the left, the goals in the middle, everything else behind the tools. */
export const mobileNavigation = ["start", "ziele"] as const;
export const placeInBar = (id: AreaId | undefined) => id === undefined ? -1 : id === "start" || id === "chat" ? 0 : id === "ziele" ? 1 : 2;

/** What the tool menu shows before anything is typed. A search in it reaches every page. */
export const tools = ["/approvals", "/studio", "/plugins", "/development", "/agents", "/telefon", "/gehirn", "/kennzahlen", "/websites", "/wallet", "/mcp", "/einstellungen"] as const satisfies readonly Page["href"][];

// Preserve the existing module API for consumers.
export type { Page as Seite };
export type { AreaId as BereichId };
export { areas as bereiche };
export { pageFor as seiteFuer };
export { areaFor as bereichFuer };
export { pagesInArea as seitenImBereich };
export { indexInArea as indexImBereich };
