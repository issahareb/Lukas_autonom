// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSalesMessages as localizedCopy } from "../locales/de";
/*
 * DISTRIBUTION — a source for website chat and phone. Both canals share the same methodology (how to
 * sell) and the same company knowledge (what to sell, at what price, with what receipts). The
 * company knowledge is NOT in the code: the operator creates it in the dashboard under "Company
 * knowledge" (table lukas_company knowledge, see profile.ts). Without company knowledge, Lukas
 * generalizes and promises no prices. consciously NOT here: tools, private data, discount power.
 * Lukas is allowed to convince in sales, but not to promise anything that the operator has not
 * released, and to thrash anyone. Pressure with invented scarcity would be a competition violation
 * (UWG) and in the end cost more customers than he brings.
 */
import { profilJetzt as profileNow, mitBetreiber as withOperator, betreiberVollname as operatorFullName } from "./operator";
import { urheberHinweis as authorHint } from "../../../../lib/lukas-core/src/author";
import { oeffentlichesWissen as publicKnowledge } from "./profile-status";

/** As Lukas calls the client: company, otherwise the name, otherwise neutral. */
function requesterName(): string {
  const p = profileNow();
  return p?.firma?.trim() || p?.name?.trim() || operatorFullName() || localizedCopy.requesterNameClient;
}

/** Company knowledge for visitors and callers, or an honest indication that it is missing. */
function offerSection(channel: "web" | "telefon",knowledge=publicKnowledge(channel)): string {
  if (knowledge) return localizedCopy.offerSectionFreefiedKnowledgeOnlyThatApplies(`${requesterName().toUpperCase()}`, `${knowledge}`);
  return localizedCopy.offerSectionNoCompanyKnowledgeHasBeen;
}

/*
 * The methodology. Deliberately written as a work instruction, not a textbook: the model is to apply
 * it, not to refer.
 */
const SALES_METHODOLOGY = localizedCopy.areDistributorProfessionalAdvisoryDurable;

/** Channel rules for text chat on the operator’s website. */
function chatRules(): string {
  const who = requesterName();
  const web = profileNow()?.website?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const tel = profileNow()?.telefonOeffentlich;
  return localizedCopy.chatRulesQuanalWebsiteChatReL(`${web ? localizedCopy.location(`${web}`) : ""}`, `${who}`, `${tel ? localizedCopy.callbackOption(`${tel}`) : ""}`, `${who}`);
}

/** Systemprompt of website chat. Stable as long as profile and company knowledge remain the same (prompt cache). */
export function websiteChatPrompt(offer=offerSection("web")): string {
  return withOperator(`${chatRules()}\n\n${authorHint()}\n\n${SALES_METHODOLOGY}\n\n${offer}`);
}

/** Use one immutable snapshot for both generation and the facts filter. */
export async function currentSalesPrompt(){
  const {customerKnowledge}=await import("./customer-knowledge");
  const offer=offerSection("web",await customerKnowledge("web"));
  return {prompt:websiteChatPrompt(offer),offer};
}

/** Distribution part for incoming business calls (attended to the telephone business prompt). */
function phoneSales(knowledge?:string): string {
  return withOperator(localizedCopy.phoneSalesDistributionTelefonPhoneSameSales(`${SALES_METHODOLOGY}`, `${offerSection("telefon",knowledge)}`));
}

/*
 * The website chat tool has NO effect on the server: the server only passes the fields to the widget
 * as a map, and the visitor only sends them via the normal website contact form by clicking. This
 * maintains the principle of "foreigners do not get tools with effect" — see docs/SAFERHEITmodel.md.
 */
const CONTACT_CARD_TOOL = {
  type: "function" as const,
  function: {
    name: "kontaktkarte",
    description:
      localizedCopy.kontaktkarteShowVisitorPreFilledRequest,
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", description: localizedCopy.nameNameVisitorIfMentioned },
        email: { type: "string", description: "E-Mail-Adresse, falls genannt" },
        telefon: { type: "string", description: localizedCopy.telefonCallBackNumberIfAny },
        leistung: {
          type: "string",
          description: localizedCopy.leistungDesiredPerformanceNameCompanyKnowledge,
        },
        zusammenfassung: {
          type: "string",
          description: localizedCopy.zusammenfassungSentencesLanguageVisitorOperationProblem,
        },
        naechster_schritt: { type: "string", enum: ["Angebot", "Rückruf", "Erstgespräch"] },
      },
      required: ["leistung", "zusammenfassung", "naechster_schritt"],
    },
  },
};

type ContactCard = {
  name: string;
  email: string;
  telefon: string;
  leistung: string;
  zusammenfassung: string;
  naechster_schritt: string;
};

/** Translate model output into a secure, limited map. */
function cleanContactCard(raw: unknown): ContactCard | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) =>
    typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
  const summary = text(r.zusammenfassung, 1200);
  if (summary.length < 10) return null;
  const email = text(r.email, 254);
  return {
    name: text(r.name, 120),
    email: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : "",
    telefon: /^[+\d][\d\s/()-]{5,24}$/.test(text(r.telefon, 30)) ? text(r.telefon, 30) : "",
    leistung: text(r.leistung, 60) || localizedCopy.leistungCleanContactStillOpen,
    zusammenfassung: summary,
    naechster_schritt: text(r.naechster_schritt, 30) || "Angebot",
  };
}

// Preserve the existing module API for consumers.
export { requesterName as auftraggeberName };
export { offerSection as angebotAbschnitt };
export { SALES_METHODOLOGY as VERTRIEBS_METHODIK };
export { phoneSales as telefonVertrieb };
export { CONTACT_CARD_TOOL as KONTAKTKARTE_TOOL };
export type { ContactCard as Kontaktkarte };
export { cleanContactCard as bereinigeKontaktkarte };
