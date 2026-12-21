// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libProfileStatusMessages as localizedCopy } from "../locales/de";
import { libProfileStatusMessages as english } from "../locales/en";
/*
 * Profile and company knowledge status in memory, WITHOUT database access. The prompt modules of the
 * public canals are built synchronously and end up in slim bunkers (distribution, telephone, check
 * scripts). Therefore, only the cache memory is located here; loading and writing makes profile.ts.
 */
import { profileNow } from "./operator";

export const AREAS = ["firma", "angebot", "referenzen", "telefon", "sonstiges"] as const;
export type Area = (typeof AREAS)[number];
export const SOURCES = ["text", "datei", "url", "chat", "import"] as const;
export type Source = (typeof SOURCES)[number];

export type KnowledgeEntry = {
  id: number;
  titel: string;
  inhalt: string;
  bereich: Area;
  oeffentlich: boolean;
  quelle: Source;
  quelleDetail: string | null;
  reihenfolge: number;
  createdAt: string;
  updatedAt: string;
};

/** Ceiling for company knowledge in the prompt of a public channel. */
const PROMPT_LIMIT = 16_000;
export const ENTRY_LIMIT = 40_000;

let knowledge: KnowledgeEntry[] = [];

export function setKnowledge(list: KnowledgeEntry[]): void {
  knowledge = list;
}

export function knowledgeNow(): KnowledgeEntry[] {
  return knowledge;
}

/* ---------- Prompt-Bausteine ---------- */

const AREA_TITLE: Record<Area, string> = {
  firma: "FIRMA",
  angebot: localizedCopy.angebotProfitPrice,
  referenzen: localizedCopy.referenzenReferencesOnlyTheseNothingInvent,
  telefon: "TELEFON-BRIEFINGS",
  sonstiges: "WEITERES",
};

const ENGLISH_AREA_TITLE: Record<Area, string> = {
  firma: "COMPANY",
  angebot: english.angebotProfitPrice,
  referenzen: english.referenzenReferencesOnlyTheseNothingInvent,
  telefon: "CALL BRIEFINGS",
  sonstiges: "OTHER",
};

/**
 * Shared company knowledge as a prompt section. order fixed (range, order, id) so that the text
 * remains stable. Telephone briefings only for the telephone channel.
 */
export function publicKnowledge(channel: "web" | "telefon" | "whatsapp", records: readonly Pick<KnowledgeEntry,"titel"|"inhalt"|"bereich"|"oeffentlich">[]=knowledge, language: "de" | "en" = "de"): string {
  const useEnglish = language === "en" && channel === "web";
  const headings = useEnglish ? ENGLISH_AREA_TITLE : AREA_TITLE;
  const parts: string[] = [];
  let lengthValue = 0;
  for (const b of AREAS) {
    if (b === "telefon" && channel !== "telefon") continue;
    const entries = records.filter((w) => w.oeffentlich===true && w.bereich === b);
    if (!entries.length) continue;
    const block = `${headings[b]}:\n` + entries.map((w) => `## ${w.titel}\n${w.inhalt}`).join("\n\n");
    if (lengthValue + block.length > PROMPT_LIMIT) {
      parts.push(block.slice(0, Math.max(0, PROMPT_LIMIT - lengthValue)) + (useEnglish ? english : localizedCopy).publicKnowledgeAbbreviated);
      break;
    }
    parts.push(block);
    lengthValue += block.length;
  }
  return parts.join("\n\n");
}

/** Short description of the operator for the PRIVATE prompt (stable part). */
export function operatorSection(): string {
  const p = profileNow();
  if (!p?.name) {
    return localizedCopy.operatorSectionIfAreUsingFacilityAssistant;
  }
  const lines = [localizedCopy.linesOperatorSectionOperator(`${p.name}`)];
  if (p.art === "selbststaendig") {
    lines.push(localizedCopy.operatorSectionSelfEmployedSupportAlsoBusiness(`${p.firma ? ` — Firma: ${p.firma}` : ""}`, `${p.branche ? ` (${p.branche})` : ""}`));
  } else if (p.art === "privat") {
    lines.push(localizedCopy.operatorSectionSupportEverydayLifeOrganizationResearch);
  }
  if (p.ort) lines.push(`Ort: ${p.ort}`);
  if (p.website) lines.push(`Website: ${p.website}`);
  if (p.ueber) lines.push(localizedCopy.operatorSectionAboutPerson(`${p.ueber.slice(0, 1500)}`));
  const intern = knowledge.filter((w) => w.bereich !== "telefon");
  if (intern.length) {
    lines.push(localizedCopy.operatorSectionCompanyKnowledgeEntriesReadThem(`${intern.length}`, `${intern.slice(0, 12).map((w) => w.titel).join(", ")}`, `${intern.length > 12 ? ", …" : ""}`));
  }
  return lines.join("\n");
}


// Preserve the existing module API for consumers.
export { AREAS as BEREICHE };
export type { Area as Bereich };
export { SOURCES as QUELLEN };
export type { Source as Quelle };
export type { KnowledgeEntry as WissensEintrag };
export { ENTRY_LIMIT as EINTRAG_GRENZE };
export { setKnowledge as setzeWissen };
export { knowledgeNow as wissenJetzt };
export { publicKnowledge as oeffentlichesWissen };
export { operatorSection as betreiberAbschnitt };
