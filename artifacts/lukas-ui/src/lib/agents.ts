// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Brain, ChartNoAxesColumn, CodeXml, GitPullRequest, Globe, Mail, MousePointerClick, type LucideIcon } from "lucide-react";
import type { AgentAbilitiesItem, AgentColour } from "@workspace/api-client-react";
import type { useT } from "@/lib/i18n";

/** The light of an agent's eyes. The server only knows the names. */
export const AGENT_LIGHT: Record<AgentColour, string> = {
  eis: "#a9c4ff", lime: "#c8f45a", minze: "#8ff0c8", gold: "#ffd166", koralle: "#ff9d85", rose: "#ffa8cf", violett: "#c7a6ff", graphit: "#c9cdd4",
};
type T = ReturnType<typeof useT>;
export const colourNames = (t: T): Record<AgentColour, string> => ({
  eis: t("Ice blue"), lime: t("Lime"), minze: t("Mint"), gold: t("Gold"), koralle: t("Coral"), rose: t("Rose"), violett: t("Lilac"), graphit: t("Graphite"),
});
export const abilities = (t: T): { id: AgentAbilitiesItem; icon: LucideIcon; name: string; about: string }[] => [
  { id: "web", icon: Globe, name: t("Internet"), about: t("Search and read pages") },
  { id: "memory", icon: Brain, name: t("Memory"), about: t("Know what Lukas knows") },
  { id: "numbers", icon: ChartNoAxesColumn, name: t("Numbers"), about: t("Read metrics and usage") },
  { id: "code", icon: CodeXml, name: t("Code"), about: t("Read, write and calculate") },
  { id: "github", icon: GitPullRequest, name: "GitHub", about: t("Projects and changes") },
  { id: "mail", icon: Mail, name: t("Mail"), about: t("Read and draft") },
  { id: "browser", icon: MousePointerClick, name: t("Browser"), about: t("Use websites") },
];
