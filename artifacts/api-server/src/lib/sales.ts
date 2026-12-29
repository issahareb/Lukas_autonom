// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSalesMessages as localizedCopy } from "../locales/de";
import { libSalesMessages as english } from "../locales/en";
import type { WebsiteLanguage } from "./public-prompt";
import {
  profileNow,
  withOperator,
  operatorFullName,
} from "./operator";
import { authorHint } from "../../../../lib/lukas-core/src/author";
import { publicKnowledge } from "./profile-status";

function salesCopy(language: WebsiteLanguage) {
  return language === "en" ? english : localizedCopy;
}

export function requesterName(language: WebsiteLanguage = "de"): string {
  const profile = profileNow();
  return (
    profile?.firma?.trim() ||
    profile?.name?.trim() ||
    operatorFullName() ||
    salesCopy(language).requesterNameClient
  );
}

/** Company terms come from the operator. Example numbers in the playbook
 * cannot supply a missing price or delivery date. */
export function offerSection(
  channel: "web" | "telefon",
  knowledge = publicKnowledge(channel),
  language: WebsiteLanguage = "de",
): string {
  const copy = salesCopy(language);
  return knowledge
    ? copy.offerSectionFreefiedKnowledgeOnlyThatApplies(requesterName(language).toUpperCase(), knowledge)
    : copy.offerSectionNoCompanyKnowledgeHasBeen;
}

export const SALES_METHODOLOGY = localizedCopy.areDistributorProfessionalAdvisoryDurable;

function chatRules(language: WebsiteLanguage): string {
  const copy = salesCopy(language);
  const who = requesterName(language);
  const website = profileNow()
    ?.website?.replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  const phone = profileNow()?.telefonOeffentlich;
  return copy.chatRulesQuanalWebsiteChatReL(
    website ? copy.location(website) : "",
    who,
    phone ? copy.callbackOption(phone) : "",
    who,
  );
}

/** Synchronous preview for a trusted local profile. Public requests always
 * use currentSalesPrompt so a stale cache cannot undo revocation. */
export function websiteChatPrompt(offer?: string, language: WebsiteLanguage = "de", current: readonly string[] = []): string {
  const terms = offer ?? offerSection("web", publicKnowledge("web", undefined, language), language);
  const sections = [
    chatRules(language),
    authorHint({ language }),
    salesCopy(language).areDistributorProfessionalAdvisoryDurable,
    terms,
    ...current.filter(Boolean),
  ];
  return withOperator(sections.join("\n\n"), language);
}

export async function currentSalesPrompt(language: WebsiteLanguage = "de") {
  const { customerKnowledge } = await import("./customer-knowledge");
  const { livePublicKnowledge } = await import("./public-sources");
  const [knowledge, current] = await Promise.all([customerKnowledge("web", language), livePublicKnowledge(language)]);
  const offer = offerSection("web", knowledge, language);
  return {
    prompt: websiteChatPrompt(offer, language, [current.facts, current.self]),
    offer,
    sources: [knowledge, current.facts],
  };
}

/** Incoming business calls retain their phone-specific instructions. */
export function phoneSales(knowledge?: string): string {
  return withOperator(
    localizedCopy.phoneSalesDistributionTelefonPhoneSameSales(
      `${SALES_METHODOLOGY}`,
      `${offerSection("telefon", knowledge)}`,
    ),
  );
}

/** Preserve the contact form's existing field names and wire enum in both
 * languages. This tool only prepares a draft for the visitor to review. */
export function contactCardTool(language: WebsiteLanguage = "de") {
  const copy = salesCopy(language);
  return {
    type: "function" as const,
    function: {
      name: "kontaktkarte",
      description: copy.kontaktkarteShowVisitorPreFilledRequest,
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", description: copy.nameNameVisitorIfMentioned },
          email: {
            type: "string",
            description:
              language === "en" ? "Email address supplied by the visitor" : "E-Mail-Adresse, falls genannt",
          },
          telefon: { type: "string", description: copy.telefonCallBackNumberIfAny },
          leistung: {
            type: "string",
            description: copy.leistungDesiredPerformanceNameCompanyKnowledge,
          },
          zusammenfassung: {
            type: "string",
            description: copy.zusammenfassungSentencesLanguageVisitorOperationProblem,
          },
          naechster_schritt: { type: "string", enum: ["Angebot", "Rückruf", "Erstgespräch"] },
        },
        required: ["leistung", "zusammenfassung", "naechster_schritt"],
      },
    },
  };
}
export const CONTACT_CARD_TOOL = contactCardTool();

export type ContactCard = {
  name: string;
  email: string;
  telefon: string;
  leistung: string;
  zusammenfassung: string;
  naechster_schritt: string;
};

/** Contact fields are suggestions until the visitor reviews the draft.
 * An assistant turn or an unrelated substring cannot supply an address. */
function visitorSupplied(card: ContactCard, visitorTurns: readonly string[]): ContactCard {
  const clean = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
  const messages = visitorTurns.map(clean);
  const addresses = messages.flatMap((turn) =>
    (turn.match(/[^\s,;:<>()"@]+@[^\s,;:<>()"@]+/gu) ?? []).map((address) => address.replace(/[.!?]+$/, "")),
  );
  const phone = (text: string) => text.replace(/[\s/()-]/g, "");
  const phones = messages.flatMap((turn) => (turn.match(/\+?\d[\d\s/()-]{4,}\d/g) ?? []).map(phone));
  const words = (value: string) =>
    clean(value)
      .split(/[^\p{L}\p{N}'-]+/u)
      .filter(Boolean)
      .join(" ");
  const name = words(card.name);
  return {
    ...card,
    name:
      name && messages.some((turn) => (" " + words(turn) + " ").includes(" " + name + " ")) ? card.name : "",
    email: addresses.includes(clean(card.email)) ? card.email : "",
    telefon: phones.includes(phone(card.telefon)) ? card.telefon : "",
  };
}

/** Parse an untrusted contact draft. */
export function cleanContactCard(
  raw: unknown,
  language: WebsiteLanguage = "de",
  visitorTurns?: readonly string[],
): ContactCard | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) =>
    typeof v === "string"
      ? v
          .replace(/[\u0000-\u001f\u007f]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, max)
      : "";
  const summary = text(r.zusammenfassung, 1200);
  if (summary.length < 10) return null;
  const email = text(r.email, 254);
  const step = text(r.naechster_schritt, 30) || "Angebot";
  if (!CONTACT_CARD_TOOL.function.parameters.properties.naechster_schritt.enum.includes(step)) return null;
  const card = {
    name: text(r.name, 120),
    email: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : "",
    telefon: /^[+\d][\d\s/()-]{5,24}$/.test(text(r.telefon, 30)) ? text(r.telefon, 30) : "",
    leistung: text(r.leistung, 60) || salesCopy(language).leistungCleanContactStillOpen,
    zusammenfassung: summary,
    naechster_schritt: step,
  };
  return visitorTurns ? visitorSupplied(card, visitorTurns) : card;
}

// Preserve the existing module API for consumers.
export { requesterName as auftraggeberName };
export { offerSection as angebotAbschnitt };
export { SALES_METHODOLOGY as VERTRIEBS_METHODIK };
export { phoneSales as telefonVertrieb };
export { CONTACT_CARD_TOOL as KONTAKTKARTE_TOOL };
export type { ContactCard as Kontaktkarte };
export { cleanContactCard as bereinigeKontaktkarte };
