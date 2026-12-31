// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import calendar from "@/assets/start/calendar.svg";
import day from "@/assets/start/alarm.svg";
import files from "@/assets/start/files.svg";
import goal from "@/assets/start/goal.svg";
import mail from "@/assets/start/mail.svg";
import numbers from "@/assets/start/numbers.svg";
import phone from "@/assets/start/phone.svg";
import plug from "@/assets/start/plug.svg";
import project from "@/assets/start/project.svg";
import pulls from "@/assets/start/pulls.svg";
import resume from "@/assets/start/resume.svg";
import talk from "@/assets/start/talk.svg";
import tasks from "@/assets/start/tasks.svg";
import wand from "@/assets/start/wand.svg";

/*
 * The server says what there is to go on: interrupted work, repositories, connections, goals. The
 * sentence is written here, in the operator's language. It only fills the input field.
 */
type Translate = ReturnType<typeof useT>;
type Purpose = "calendar" | "mail" | "tasks" | "numbers" | "files" | "other";
export type Hint = {
  kind: "resume" | "pulls" | "repository" | "connection" | "mail" | "calls" | "goal" | "conversation";
  subject: string; detail?: string; count?: number; conversationId?: number; purpose?: Purpose;
};
/** A card: picture, headline, what Lukas would do, and the word on the button. */
export type Suggestion = { key: string; picture: string; label: string; text: string; action: string; prompt: string; conversationId?: number };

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

const connections: Record<Purpose, [string, (t: Translate, name: string) => [label: string, text: string, action: string, prompt: string]]> = {
  calendar: [calendar, (t, name) => [t("Termine der Woche aus {name}", { name }), t("Ich sage dir, was ansteht und was du vorbereiten solltest."), t("Woche ansehen"), t("Welche Termine stehen diese Woche in {name} an, und was sollte ich vorbereiten?", { name })]],
  mail: [mail, (t, name) => [t("Neue Nachrichten aus {name}", { name }), t("Ich sage dir, was eine Antwort braucht. Gesendet wird nichts."), t("Nachrichten lesen"), t("Fasse die neuen Nachrichten aus {name} zusammen und sag mir, was eine Antwort braucht. Sende noch nichts.", { name })]],
  tasks: [tasks, (t, name) => [t("Offene Aufgaben aus {name}", { name }), t("Ich sortiere sie danach, was am wichtigsten ist."), t("Aufgaben sortieren"), t("Welche Aufgaben sind in {name} offen, und womit sollte ich anfangen?", { name })]],
  numbers: [numbers, (t, name) => [t("Aktuelle Zahlen aus {name}", { name }), t("Ich sehe nach und sage dir, was auffällt."), t("Zahlen ansehen"), t("Was zeigen die aktuellen Zahlen aus {name}, und was fällt daran auf?", { name })]],
  files: [files, (t, name) => [t("Zuletzt geändert in {name}", { name }), t("Ich zeige dir, was in deinen Dateien neu ist."), t("Nachsehen"), t("Was wurde in {name} zuletzt geändert?", { name })]],
  other: [plug, (t, name) => [t("Ideen mit {name}", { name }), t("Drei Dinge, die ich dir damit abnehmen kann."), t("Ideen zeigen"), t("Nenne mir drei Dinge, die du mit {name} für mich erledigen kannst.", { name })]],
};

export function describeHint(hint: Hint, t: Translate): Suggestion | null {
  const { kind, subject: name, detail, count = 0, conversationId } = hint;
  const item = (picture: string, label: string, text: string, action: string, prompt: string, id?: number): Suggestion =>
    ({ key: [kind, name, id ?? ""].join(":"), picture, label, text, action, prompt, conversationId: id });
  switch (kind) {
    // The server continues an interrupted task only for this wording (work-progress.ts).
    case "resume": return conversationId ? item(resume, t("Weitermachen: {name}", { name }), t("Hier wurde ich unterbrochen."), t("Weitermachen"), t("Setze den unterbrochenen Auftrag fort. Prüfe den aktuellen Stand."), conversationId) : null;
    case "conversation": return conversationId ? item(talk, t("Zurück zu: {name}", { name }), t("Unser letztes Gespräch dazu."), t("Gespräch öffnen"), "", conversationId) : null;
    case "pulls": return item(pulls, count === 1 ? t("Ein offener Pull Request in {name}", { name }) : t("{count} offene Pull Requests in {name}", { count, name }),
      detail ? t("Der neueste: {name}", { name: detail }) : t("Ich sehe nach, was sie ändern und was sie blockiert."), t("Jetzt prüfen"),
      t("Schau dir die offenen Pull Requests in {name} an. Was ändern sie, was blockiert sie, und welcher ist als Nächstes dran?", { name }));
    case "repository": return item(project, t("Neues in {name}", { name }), t("Die letzten Änderungen und der nächste Schritt."), t("Zeig es mir"), t("Was hat sich in {name} zuletzt geändert, und was ist der nächste sinnvolle Schritt?", { name }));
    case "goal": return item(goal, t("Nächster Schritt: {name}", { name }), detail || t("Ich nenne dir, was dich jetzt weiterbringt."), t("Schritt zeigen"), t("Was ist der nächste konkrete Schritt für mein Ziel „{name}“?", { name }));
    case "mail": return item(mail, t("Neue E-Mails zusammenfassen"), t("Ich sage dir, was eine Antwort braucht. Gesendet wird nichts."), t("E-Mails lesen"), t("Fasse meine neuen E-Mails zusammen und sag mir, was eine Antwort braucht. Sende noch nichts."));
    case "calls": return item(phone, count === 1 ? t("Eine neue Telefonanfrage") : t("{count} neue Telefonanfragen", { count }), t("Worum es geht und wen du zuerst zurückrufst."), t("Zusammenfassen"), t("Fasse die neuen Telefonanfragen zusammen und sag mir, wen ich zuerst zurückrufen sollte."));
    case "connection": {
      const [picture, words] = connections[hint.purpose ?? "other"] ?? connections.other;
      return item(picture, ...words(t, name));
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
    ...([
      [day, t("Was ist heute wichtig?"), t("Ich ordne deinen Tag nach dem, was zählt."), t("Tag ordnen")],
      [goal, t("Lass uns meine Ziele sortieren."), t("Was zuerst, was später, was gar nicht mehr."), t("Ziele sortieren")],
      [wand, t("Was kannst du mir heute abnehmen?"), t("Drei Dinge, die dir heute Zeit sparen."), t("Ideen zeigen")],
    ] as const).map(([picture, prompt, text, action]): Suggestion => ({ key: prompt, picture, label: prompt, text, action, prompt })),
  ], [hints, t]);
  return { ready, items };
}
