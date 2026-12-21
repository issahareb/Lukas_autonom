// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPublicPromptMessages as localizedCopy } from "../locales/de";
import { libPublicPromptMessages as english } from "../locales/en";
import { db } from "@workspace/db";
import { memoriesTable } from "@workspace/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { lukasSoul } from "./lukas-soul";
import { getLukasStatus } from "./lukas-status";
import { mitBetreiber as withOperator, profilJetzt as profileNow } from "./operator";
import { customerKnowledge } from "./customer-knowledge";
import { urheberHinweis as authorHint } from "../../../../lib/lukas-core/src/author";

export type WebsiteLanguage = "en" | "de";

/** Generate the model input and the evidence for the number filter from
 * one snapshot. Style, attribution, mood and tool examples are never
 * customer terms. A fresh request resolves current visibility again. */
async function publicContext(channel: "web" | "whatsapp", language: WebsiteLanguage) {
  const copy = language === "en" ? english : localizedCopy;
  const [publicMemories, status, knowledge] = await Promise.all([
    privateKnowledgeAllowed()
      ? db
          .select()
          .from(memoriesTable)
          .where(
            and(
              eq(memoriesTable.category, "public"),
              isNull(memoriesTable.gueltigBis),
              isNull(memoriesTable.ersetztDurch),
            ),
          )
          .orderBy(desc(memoriesTable.importance))
          .limit(30)
      : [],
    getLukasStatus().catch(() => null),
    customerKnowledge(channel, language),
  ]);
  const facts = publicMemories.map((item) => cleanKnowledge(item.content));
  const mood = status ? copy.moodLineBuildCurrentVoiceEnergyLetShine(status.mood, status.energy) : "";
  const website = profileNow()
    ?.website?.replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  const location =
    channel === "whatsapp"
      ? localizedCopy.ortBuildPublicAreWritingWhatsAppSomeone
      : copy.ortBuildPublicAreEmbeddedWebsiteBetreiber(website ? ` (${website})` : "");
  const prompt = copy.buildPublicSystemAreLukasBetreibersPersonalAi(
    location,
    mood,
    authorHint({ language }),
    channel === "web" ? copy.visitorProfile : lukasSoul(),
    facts.map((fact) => `- ${fact}`).join("\n") || copy.noFacts,
    knowledge ? `\n${knowledge}\n` : "",
    channel === "whatsapp" ? localizedCopy.channelRulesBuildConversationAboutWhatsappForeignNumber : "",
  );
  return { prompt: withOperator(prompt, language), sources: [...facts, knowledge] };
}

export function currentWebsitePrompt(language: WebsiteLanguage = "de") {
  return publicContext("web", language);
}

/** Keep telephone and WhatsApp on their existing profiles. External calls
 * return before reading any memories, status or other customer context. */
export async function buildPublicSystemPrompt(
  channel: "web" | "whatsapp" | "telefon" = "web",
  language: WebsiteLanguage = "de",
): Promise<string> {
  if (channel === "telefon") {
    return withOperator(localizedCopy.buildPublicSystemReLukasAiAssistantRe(authorHint()));
  }
  return (await publicContext(channel, channel === "web" ? language : "de")).prompt;
}
