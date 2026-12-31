// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AlignLeft, Languages, PenLine, SearchCheck, SunMedium, Target, UsersRound, type LucideIcon } from "lucide-react";
import type { useT } from "@/lib/i18n";

/** What "/" offers over the message bar. Choosing one writes its beginning into the field. The iPhone app has the same list (SlashCommand.swift). */
export type SlashCommand = { id: string; icon: LucideIcon; name: string; about: string; text: string };

export function slashCommands(t: ReturnType<typeof useT>): SlashCommand[] {
  const own = (id: string, icon: LucideIcon, name: string, about: string, text = `/${name} `) => ({ id, icon, name, about, text });
  return [
    own("goal", Target, t("goal"), t("Set a goal, with a rhythm if you like: “every Monday at 9”")),
    own("agent", UsersRound, t("agent"), t("Give an agent a task")),
    own("research", SearchCheck, t("research"), t("Search thoroughly, with sources")),
    own("today", SunMedium, t("today"), t("What today brings"), `/${t("today")}`),
    own("summary", AlignLeft, t("summarize"), t("The essentials in a few sentences"), t("Summarize this in a few sentences: ")),
    own("write", PenLine, t("write"), t("Draft a mail, post or letter"), t("Write a draft for ")),
    own("translate", Languages, t("translate"), t("Into another language"), t("Translate into German: ")),
  ];
}

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** Only while the first word is being typed. "/ziel laufen" is a message, "1/2" is one too. */
export function matchingCommands(draft: string, commands: SlashCommand[]) {
  if (!/^\/\S*$/.test(draft)) return [];
  const typed = plain(draft.slice(1));
  return commands.filter(c => plain(c.name).startsWith(typed) || c.id.startsWith(typed));
}
