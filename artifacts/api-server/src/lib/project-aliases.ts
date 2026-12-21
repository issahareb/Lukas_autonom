// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libProjectAliasesMessages as localizedCopy } from "../locales/de";
/**
 * Reviewed project identities. Add aliases only with evidence; never infer an identity from fuzzy
 * similarity ("Shopbot" is not "Shop B"). Configuration uses LUKAS_PROJECTS (legacy LUKAS_PROJEKTE), a JSON
 * array with { id, title, domain, repository, aliases[] } per project of the operator. Without
 * variables, Lukas knows no fixed project identities.
 */
type Project = { id: string; titel: string; domain: string; repository: string; aliases: string[] };
function loadProjects(): Project[] {
  try {
    // Never combine installations. An invalid override must not silently
    // import a potentially unrelated legacy set of project identities.
    const raw = JSON.parse(process.env.LUKAS_PROJECTS?.trim() || process.env.LUKAS_PROJEKTE?.trim() || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((p) => {
      const o = p as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
      const id = str(o.id).toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!id) return [];
      const aliases = Array.isArray(o.aliases) ? o.aliases.map(str).filter(Boolean).slice(0, 40) : [];
      return [{ id, titel: str(o.title) || str(o.titel) || id, domain: str(o.domain).toLowerCase(), repository: str(o.repository), aliases: [...new Set([id, "project:" + id, ...aliases])] }];
    }).slice(0, 50);
  } catch {
    return [];
  }
}
export const PROJECTS: Project[] = loadProjects();
const basis = (s: string) => s.normalize("NFKC").toLowerCase().trim()
  .replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/[ _-]+/g, " ");
export function projectForAlias(s: string) {
  // Resolve URLs by their parsed authority, never by a matching substring.
  // A project page is still the same project; a lookalike host or userinfo is not.
  if (/^https?:\/\//i.test(s.trim())) {
    try {
      const url = new URL(s.trim());
      if (url.username || url.password || url.port) return undefined;
      return PROJECTS.find(p => [p.domain, "www." + p.domain].includes(url.hostname.toLowerCase()) ||
        (url.hostname.toLowerCase() === "github.com" &&
          url.pathname.replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase() === "/" + p.repository.toLowerCase()));
    } catch { return undefined; }
  }
  const key = basis(s);
  return PROJECTS.find(p => p.aliases.some(a => basis(a) === key));
}
export function projectsInText(text: string) {
  const s = text.normalize("NFKC").toLowerCase();
  const urls = s.match(/https?:\/\/[^\s<>"']+/g) ?? [];
  const urlProjects = urls.map(url => projectForAlias(url.replace(/[),;!?.]+$/, ""))).filter(Boolean);
  const plain = s.replace(/https?:\/\/[^\s<>"']+/g, " ");
  return PROJECTS.filter(p => urlProjects.includes(p) || p.aliases.some(alias => {
    const pattern = alias.toLowerCase().split(/[ _-]+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ _-]+");
    return new RegExp(`(?<![\\p{L}\\p{N}_.@:/-])${pattern}(?![\\p{L}\\p{N}_@-]|\\.[\\p{L}\\p{N}]|:\\d)`, "u").test(plain);
  }));
}
export function projectKey(s: string): string {
  return projectForAlias(s)?.id ?? s.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 120);
}
export function aliasKey(keys: string[]): string[] {
  return [...new Set(keys.flatMap(k => {
    const p = projectForAlias(k);
    return p ? [p.id, ...p.aliases.flatMap(a => [a, "https://" + a, "https://" + a + "/"])
      .map(a => a.trim().toLowerCase().replace(/\s+/g, "_"))] : [k];
  }))];
}
export function projectContext(query: string): string {
  return projectsInText(query).map(p => `[Projekt ${p.id}] ${p.titel}; Domain: ${p.domain}; Repository: ${p.repository}. ` +
    localizedCopy.joinProjectContextTheseNamesBelongSameProject).join("\n");
}

// Preserve the existing module API for consumers.
export { PROJECTS as PROJEKTE };
export { projectForAlias as projektFuerAlias };
export { projectsInText as projekteImText };
export { projectKey as projektSchluessel };
export { aliasKey as aliasSchluessel };
export { projectContext as projektKontext };
