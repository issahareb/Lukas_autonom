// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Reviewed project identities. Add aliases only with evidence; never
 * infer an identity from fuzzy similarity ("Shopbot" is not "Shop B").
 *
 * Konfiguration statt Code: LUKAS_PROJEKTE ist ein JSON-Array mit
 * { id, titel, domain, repository, aliases[] } je Projekt des Betreibers.
 * Ohne Variable kennt Lukas keine festen Projektidentitaeten. */
type Projekt = { id: string; titel: string; domain: string; repository: string; aliases: string[] };
function ladeProjekte(): Projekt[] {
  try {
    const roh = JSON.parse(process.env.LUKAS_PROJEKTE?.trim() || "[]") as unknown;
    if (!Array.isArray(roh)) return [];
    return roh.flatMap((p) => {
      const o = p as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
      const id = str(o.id).toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!id) return [];
      const aliases = Array.isArray(o.aliases) ? o.aliases.map(str).filter(Boolean).slice(0, 40) : [];
      return [{ id, titel: str(o.titel) || id, domain: str(o.domain).toLowerCase(), repository: str(o.repository), aliases: [...new Set([id, "project:" + id, ...aliases])] }];
    }).slice(0, 50);
  } catch {
    return [];
  }
}
export const PROJEKTE: Projekt[] = ladeProjekte();
const basis = (s: string) => s.normalize("NFKC").toLowerCase().trim()
  .replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/[ _-]+/g, " ");
export function projektFuerAlias(s: string) {
  // Resolve URLs by their parsed authority, never by a matching substring.
  // A project page is still the same project; a lookalike host or userinfo is not.
  if (/^https?:\/\//i.test(s.trim())) {
    try {
      const url = new URL(s.trim());
      if (url.username || url.password || url.port) return undefined;
      return PROJEKTE.find(p => [p.domain, "www." + p.domain].includes(url.hostname.toLowerCase()) ||
        (url.hostname.toLowerCase() === "github.com" &&
          url.pathname.replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase() === "/" + p.repository.toLowerCase()));
    } catch { return undefined; }
  }
  const key = basis(s);
  return PROJEKTE.find(p => p.aliases.some(a => basis(a) === key));
}
export function projekteImText(text: string) {
  const s = text.normalize("NFKC").toLowerCase();
  const urls = s.match(/https?:\/\/[^\s<>"']+/g) ?? [];
  const urlProjects = urls.map(url => projektFuerAlias(url.replace(/[),;!?.]+$/, ""))).filter(Boolean);
  const plain = s.replace(/https?:\/\/[^\s<>"']+/g, " ");
  return PROJEKTE.filter(p => urlProjects.includes(p) || p.aliases.some(alias => {
    const pattern = alias.toLowerCase().split(/[ _-]+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ _-]+");
    return new RegExp(`(?<![\\p{L}\\p{N}_.@:/-])${pattern}(?![\\p{L}\\p{N}_@-]|\\.[\\p{L}\\p{N}]|:\\d)`, "u").test(plain);
  }));
}
export function projektSchluessel(s: string): string {
  return projektFuerAlias(s)?.id ?? s.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 120);
}
export function aliasSchluessel(keys: string[]): string[] {
  return [...new Set(keys.flatMap(k => {
    const p = projektFuerAlias(k);
    return p ? [p.id, ...p.aliases.flatMap(a => [a, "https://" + a, "https://" + a + "/"])
      .map(a => a.trim().toLowerCase().replace(/\s+/g, "_"))] : [k];
  }))];
}
export function projektKontext(query: string): string {
  return projekteImText(query).map(p => `[Projekt ${p.id}] ${p.titel}; Domain: ${p.domain}; Repository: ${p.repository}. ` +
    `Diese Bezeichnungen gehören zum selben Projekt. Angaben zu Zustand und Fortschritt brauchen die folgenden Quellen.`).join("\n");
}
