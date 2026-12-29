// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChartNoAxesColumn, CirclePlay, Files, GitBranch, GitPullRequest, ListTodo, Mail, MessageSquare,
  Phone, Plug, Sparkles, Target, type LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";

/*
 * The server says what there is to go on: interrupted work, repositories, connections, goals. The
 * sentence is written here, in the operator's language. It only fills the input field.
 */
type Translate = ReturnType<typeof useT>;
type Purpose = "calendar" | "mail" | "tasks" | "numbers" | "files" | "other";
export type Hint = {
  kind: "resume" | "pulls" | "repository" | "connection" | "mail" | "calls" | "goal" | "conversation";
  subject: string; count?: number; conversationId?: number; purpose?: Purpose;
};
export type Suggestion = { key: string; icon: LucideIcon; label: string; prompt: string; conversationId?: number };

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
/** Kept between visits, so the start page does not begin empty every time. */
let known: Hint[] = [];

async function load(): Promise<{ hints: Hint[]; pending: boolean }> {
  const token = localStorage.getItem("lukas_token");
  const r = await fetch(`${BASE}/api/lukas/prompt-suggestions`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(String(r.status));
  const data = await r.json();
  const rows: unknown[] = Array.isArray(data?.suggestions) ? data.suggestions : [];
  return { hints: rows.filter((row): row is Hint => typeof (row as Hint)?.kind === "string" && typeof (row as Hint).subject === "string"), pending: data?.pending === true };
}

const connections: Record<Purpose, [LucideIcon, (t: Translate, name: string) => [string, string]]> = {
  calendar: [CalendarDays, (t, name) => [t("Termine der Woche aus {name}", { name }), t("Welche Termine stehen diese Woche in {name} an, und was sollte ich vorbereiten?", { name })]],
  mail: [Mail, (t, name) => [t("Neue Nachrichten aus {name}", { name }), t("Fasse die neuen Nachrichten aus {name} zusammen und sag mir, was eine Antwort braucht. Sende noch nichts.", { name })]],
  tasks: [ListTodo, (t, name) => [t("Offene Aufgaben aus {name}", { name }), t("Welche Aufgaben sind in {name} offen, und womit sollte ich anfangen?", { name })]],
  numbers: [ChartNoAxesColumn, (t, name) => [t("Aktuelle Zahlen aus {name}", { name }), t("Was zeigen die aktuellen Zahlen aus {name}, und was fällt daran auf?", { name })]],
  files: [Files, (t, name) => [t("Zuletzt geändert in {name}", { name }), t("Was wurde in {name} zuletzt geändert?", { name })]],
  other: [Plug, (t, name) => [t("Ideen mit {name}", { name }), t("Nenne mir drei Dinge, die du mit {name} für mich erledigen kannst.", { name })]],
};

export function describeHint(hint: Hint, t: Translate): Suggestion | null {
  const { kind, subject: name, count = 0, conversationId } = hint;
  const item = (icon: LucideIcon, label: string, prompt: string, id?: number): Suggestion =>
    ({ key: [kind, name, id ?? ""].join(":"), icon, label, prompt, conversationId: id });
  switch (kind) {
    // The server continues an interrupted task only for this wording (work-progress.ts).
    case "resume": return conversationId ? item(CirclePlay, t("Weitermachen: {name}", { name }), t("Setze den unterbrochenen Auftrag fort. Prüfe den aktuellen Stand."), conversationId) : null;
    case "conversation": return conversationId ? item(MessageSquare, t("Zurück zu: {name}", { name }), "", conversationId) : null;
    case "pulls": return item(GitPullRequest, count === 1 ? t("Ein offener Pull Request in {name}", { name }) : t("{count} offene Pull Requests in {name}", { count, name }),
      t("Schau dir die offenen Pull Requests in {name} an. Was ändern sie, was blockiert sie, und welcher ist als Nächstes dran?", { name }));
    case "repository": return item(GitBranch, t("Neues in {name}", { name }), t("Was hat sich in {name} zuletzt geändert, und was ist der nächste sinnvolle Schritt?", { name }));
    case "goal": return item(Target, t("Nächster Schritt: {name}", { name }), t("Was ist der nächste konkrete Schritt für mein Ziel „{name}“?", { name }));
    case "mail": return item(Mail, t("Neue E-Mails zusammenfassen"), t("Fasse meine neuen E-Mails zusammen und sag mir, was eine Antwort braucht. Sende noch nichts."));
    case "calls": return item(Phone, count === 1 ? t("Eine neue Telefonanfrage") : t("{count} neue Telefonanfragen", { count }), t("Fasse die neuen Telefonanfragen zusammen und sag mir, wen ich zuerst zurückrufen sollte."));
    case "connection": {
      const [icon, words] = connections[hint.purpose ?? "other"] ?? connections.other;
      return item(icon, ...words(t, name));
    }
    default: return null;
  }
}

/** What fits right now comes first. General questions follow, so a new installation is not empty either. */
export function usePromptSuggestions(): { ready: boolean; items: Suggestion[] } {
  const t = useT();
  const [hints, setHints] = useState(known);
  const [ready, setReady] = useState(known.length > 0);
  useEffect(() => {
    let off = false;
    let timer: number | undefined;
    const run = (again: boolean) => load().then(({ hints: next, pending }) => {
      if (off) return;
      known = next;
      setHints(next);
      if (pending && again) timer = window.setTimeout(() => void run(false), 3_000);
    }).catch(() => { /* The general questions remain. */ }).finally(() => { if (!off) setReady(true); });
    void run(true);
    return () => { off = true; window.clearTimeout(timer); };
  }, []);
  const items = useMemo(() => [
    ...hints.flatMap(hint => describeHint(hint, t) ?? []),
    ...[t("Was ist heute wichtig?"), t("Lass uns meine Ziele sortieren."), t("Was kannst du mir heute abnehmen?")]
      .map((prompt): Suggestion => ({ key: prompt, icon: Sparkles, label: prompt, prompt })),
  ], [hints, t]);
  return { ready, items };
}
