// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPublicPromptMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import { memoriesTable } from "@workspace/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { lukasSoul } from "./lukas-soul";
import { getLukasStatus } from "./lukas-status";
import { mitBetreiber as withOperator, profilJetzt as profileNow } from "./operator";
import { customerKnowledge } from "./customer-knowledge";
import { urheberHinweis as authorHint } from "../../../../lib/lukas-core/src/author";

/*
 * The public Lukas. It's deliberately peculiar because it needs several canals: the widget on the
 * operator's website, WhatsApp conversations with other people's numbers, and outgoing phone calls.
 * Two copies of the same prompt would be dangerous — you would only ever have one of them and forget
 * the other. The key difference with buildSystemPrompt(): nothing private flows in here. No goals,
 * no diary, no conversation memories — only memories that are marked expressly as "public".
 */
export async function buildPublicSystemPrompt(channel: "web" | "whatsapp" | "telefon" = "web"): Promise<string> {
  // External phone calls need the task, not the portfolio or owner's biography.
  // Return before fetching memories/status or interpolating the shared soul.
  if (channel === "telefon") {
    return withOperator(localizedCopy.buildPublicSystemReLukasAiAssistantRe(`${authorHint()}`));
  }
  // Visitors get ONLY curated facts: memories with category "public".
  const [publicMemories, status] = await Promise.all([
    privateKnowledgeAllowed() ? db.select().from(memoriesTable)
      .where(and(eq(memoriesTable.category, "public"),isNull(memoriesTable.gueltigBis),isNull(memoriesTable.ersetztDurch)))
      .orderBy(desc(memoriesTable.importance)).limit(30) : [],
    getLukasStatus().catch(() => null),
  ]);
  const facts = publicMemories.map((m) => `- ${cleanKnowledge(m.content)}`).join("\n");
  const moodLine = status
    ? localizedCopy.moodLineBuildCurrentVoiceEnergyLetShine(`${status.mood}`, `${status.energy}`)
    : "";

  const web = profileNow()?.website?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const ort =
    channel === "whatsapp"
      ? localizedCopy.ortBuildPublicAreWritingWhatsAppSomeone
      : localizedCopy.ortBuildPublicAreEmbeddedWebsiteBetreiber(`${web ? ` (${web})` : ""}`);
  const companyKnowledge = await customerKnowledge(channel);

  const channelRules =
    channel === "whatsapp"
      ? localizedCopy.channelRulesBuildConversationAboutWhatsappForeignNumber
      : "";

  return withOperator(localizedCopy.buildPublicSystemAreLukasBetreibersPersonalAi(`${ort}`, `${moodLine}`, `${authorHint()}`, `${lukasSoul()}`, `${facts || localizedCopy.noFacts}`, `${companyKnowledge ? `\n${companyKnowledge}\n` : ""}`, `${channelRules}`));
}
