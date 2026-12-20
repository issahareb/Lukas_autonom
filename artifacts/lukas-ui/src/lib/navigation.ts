// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { CodeXml, House, MessageSquare, Phone, PhoneIncoming, Network, Brain, Target, BookOpen, Film, Inbox, Lightbulb, ShieldCheck, Plug, BarChart3, KeyRound, AlertTriangle, Layers, Settings2, GraduationCap, Building2, SlidersHorizontal } from "lucide-react";

/*
 * Jede Seite gehört zu genau einem Bereich. Die Seitenleiste zeigt Bereiche,
 * der Seitenkopf die Seiten des Bereichs als Umschalter. So steht nichts
 * doppelt da: links WO, oben WELCHE ANSICHT.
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
  { href: "/studio", label: "Studio", icon: Film, group: "Arbeitsraum", bereich: "studio", tone: "rose" },
  { href: "/development", label: "Entwicklung", icon: CodeXml, group: "Arbeitsraum", bereich: "studio", tone: "mint" },
  { href: "/gehirn", label: "Gehirn", icon: Network, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/memory", label: "Gedächtnis", icon: Brain, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/diary", label: "Tagebuch", icon: BookOpen, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/skills", label: "Skills", icon: GraduationCap, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/firmenwissen", label: "Firmenwissen", icon: Building2, group: "Wissen", bereich: "wissen", tone: "violet" },
  { href: "/kennzahlen", label: "Kennzahlen", icon: BarChart3, group: "System", bereich: "system", tone: "mint" },
  { href: "/mcp", label: "Verbindungen", icon: Plug, group: "System", bereich: "system", tone: "cyan" },
  { href: "/zugaenge", label: "Zugänge", icon: KeyRound, group: "System", bereich: "system", tone: "cyan" },
  { href: "/diagnostics", label: "Diagnose", icon: AlertTriangle, group: "System", bereich: "system", tone: "cyan" },
  { href: "/einstellungen", label: "Einstellungen", icon: SlidersHorizontal, group: "System", bereich: "system", tone: "cyan" },
] as const;

export type Seite = (typeof navigation)[number];
export type BereichId = Seite["bereich"];

export const bereiche = [
  { id: "start", label: "Übersicht", icon: House, start: "/" },
  { id: "chat", label: "Chat", icon: MessageSquare, start: "/chat" },
  { id: "posteingang", label: "Posteingang", icon: Inbox, start: "/approvals" },
  { id: "telefon", label: "Telefon", icon: Phone, start: "/telefon" },
  { id: "ziele", label: "Ziele", icon: Target, start: "/goals" },
  { id: "studio", label: "Studio", icon: Film, start: "/studio" },
  { id: "wissen", label: "Wissen", icon: Layers, start: "/gehirn" },
  { id: "system", label: "System", icon: Settings2, start: "/kennzahlen" },
] as const satisfies readonly { id: BereichId; label: string; icon: unknown; start: string }[];

export const navigationGroups = ["Arbeitsraum", "Wissen", "Entscheidungen", "System"] as const;

export const seiteFuer = (pfad: string) => navigation.find((n) => n.href === pfad);
export const bereichFuer = (pfad: string) => bereiche.find((b) => b.id === seiteFuer(pfad)?.bereich);
export const seitenImBereich = (id: BereichId) => navigation.filter((n) => n.bereich === id);

export function indexImBereich(pfad: string) {
  const seite = seiteFuer(pfad);
  if (!seite) return null;
  return { bereich: seite.bereich, index: seitenImBereich(seite.bereich).findIndex((n) => n.href === pfad) };
}

/** Untere Leiste am Handy: die vier häufigsten Ziele, dann „Mehr“. */
export const mobileNavigation = ["start", "chat", "posteingang", "telefon"] as const;
