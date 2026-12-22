// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./clarification.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, Check, Dices, PenLine } from "lucide-react";
import { useT } from "@/lib/i18n";
import { Button } from "./ui/button";
import type { ToolStep } from "./tool-steps";

type Option = string | { text: string; erklaerung?: string };
export type Clarification = {
  surface: "lukas-rueckfrage"; id: string; conversationId: number;
  fragen: { frage: string; optionen?: Option[]; empfohlen?: number; mehrfach?: boolean }[];
};
type Draft = { picked: string[]; own: string };
const optionText = (option: Option) => typeof option === "string" ? option : option.text;
const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
const validOption = (option: Option) => text(option, 160) || (typeof option === "object" && option !== null && text(option.text, 160) && (option.erklaerung === undefined || text(option.erklaerung, 200)));

export function clarificationFromSteps(steps: ToolStep[], conversationId: number | null): Clarification | null {
  for (const step of [...steps].reverse()) {
    if (!step.ok || !["frage_betreiber", "mcp_call"].includes(step.tool)) continue;
    try {
      const r = JSON.parse(step.result);
      if (r.surface !== "lukas-rueckfrage" || typeof r.id !== "string" || r.conversationId !== conversationId || !Array.isArray(r.fragen) || r.fragen.length < 1 || r.fragen.length > 3) continue;
      if (!r.fragen.every((f: Clarification["fragen"][number]) => text(f.frage, 500) && (!f.optionen || (Array.isArray(f.optionen) && f.optionen.length <= 4 && f.optionen.every(validOption))))) continue;
      return r;
    } catch { /* Ordinary tool output is never treated as a question. */ }
  }
  return null;
}

/** The answers inside a reply to a card, without the wording Lukas needs around them. */
export function repliedAnswers(message: string): string[] | null {
  const body = /^(?:Antwort auf deine Rückfrage:|Answer to your follow-up question:?)\n([\s\S]+)$/.exec(message)?.[1];
  return body ? body.split(/\n(?=\d\. )/).map(part => part.replace(/^\d\. (?:Antwort: )?/, "").trim()).filter(Boolean) : null;
}

const key = (id: string) => `lukas_question_${id}`;
function savedDrafts(question: Clarification): Draft[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key(question.id)) ?? "null");
    if (Array.isArray(saved) && saved.length === question.fragen.length && saved.every(d => Array.isArray(d?.picked) && typeof d.own === "string")) return saved;
  } catch { /* Start with an empty card. */ }
  return question.fragen.map(() => ({ picked: [], own: "" }));
}

/** Lukas asks inside the conversation: tap an answer, write an own one, or leave the decision to him. */
export function ClarificationCard({ frage: question, busy, antworten: onAnswer }: { frage: Clarification; busy: boolean; antworten: (text: string) => Promise<boolean> }) {
  const t = useT();
  const [drafts, setDrafts] = useState<Draft[]>(() => savedDrafts(question));
  const [at, setAt] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null), shownAt = useRef(0);
  // Focus follows the question at once, before anyone can type into the next one. Not on first appearance.
  useLayoutEffect(() => { if (shownAt.current !== at) { shownAt.current = at; heading.current?.focus(); } }, [at]);
  useEffect(() => { try { sessionStorage.setItem(key(question.id), JSON.stringify(drafts)); } catch { /* Only a convenience. */ } }, [drafts, question.id]);

  const current = question.fragen[at], draft = drafts[at];
  const lastOne = at === question.fragen.length - 1;
  const blocked = busy || sending;
  const answerOf = (d: Draft) => [...d.picked, d.own.trim()].filter(Boolean).join(", ");
  const change = (next: Draft) => setDrafts(all => all.map((d, i) => i === at ? next : d));

  async function proceed(next: Draft) {
    const all = drafts.map((d, i) => i === at ? next : d);
    setDrafts(all); setError("");
    if (!answerOf(next)) return;
    if (!lastOne) { setAt(at + 1); return; }
    const open = all.findIndex(d => !answerOf(d));
    if (open >= 0) { setAt(open); return; }
    setSending(true);
    try {
      const reply = t("Answer to your follow-up question\n") + all.map((d, i) => t("{n}. {answer}", { n: i + 1, answer: answerOf(d) })).join("\n");
      if (await onAnswer(reply)) { try { sessionStorage.removeItem(key(question.id)); } catch { /* Already gone. */ } }
      else setError(t("Could not confirm your reply. Your draft is still here."));
    } catch { setError(t("Could not send. Your draft is still here.")); }
    finally { setSending(false); }
  }
  function pick(option: string) {
    if (current.mehrfach) change({ ...draft, picked: draft.picked.includes(option) ? draft.picked.filter(o => o !== option) : [...draft.picked, option] });
    else void proceed({ picked: [option], own: "" });
  }

  return (
    <section className="frage-karte" aria-label={t("Lukas has a follow-up question")} aria-busy={sending}>
      <div className="frage-kopf">
        <span>{t("Lukas asks you")}</span>
        {question.fragen.length > 1 && <span className="frage-stand">{question.fragen.map((_, i) => <i key={i} data-da={i <= at || undefined} />)}{t("{n} of {all}", { n: at + 1, all: question.fragen.length })}</span>}
      </div>
      <h3 ref={heading} tabIndex={-1}>{current.frage}</h3>
      {current.optionen && (
        <div className="frage-antworten" role={current.mehrfach ? "group" : "radiogroup"} aria-label={current.frage}>
          {current.optionen.map((option, i) => {
            const label = optionText(option), chosen = draft.picked.includes(label);
            return (
              <button key={label} type="button" role={current.mehrfach ? "checkbox" : "radio"} aria-checked={chosen} disabled={blocked} onClick={() => pick(label)}>
                <span className="frage-nummer">{chosen ? <Check aria-hidden="true" /> : i + 1}</span>
                <span className="frage-wort"><b>{label}</b>{typeof option === "object" && option.erklaerung && <small>{option.erklaerung}</small>}</span>
                {current.empfohlen === i + 1 && <em>{t("Recommended")}</em>}
              </button>
            );
          })}
        </div>
      )}
      <form className="frage-eigene" onSubmit={e => { e.preventDefault(); if (!blocked) void proceed(current.mehrfach ? draft : { picked: [], own: draft.own }); }}>
        <PenLine aria-hidden="true" />
        <textarea rows={1} maxLength={5000} value={draft.own} disabled={blocked} placeholder={t("Own answer …")} aria-label={t("Reply to {v1}", { v1: current.frage })}
          onChange={e => change({ ...draft, own: e.target.value })}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        {(draft.own.trim() || draft.picked.length > 0) && <button type="submit" disabled={blocked} aria-label={lastOne ? t("Send reply") : t("Next question")}>{lastOne ? <ArrowUp aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}</button>}
      </form>
      {error && <p role="alert" className="frage-fehler">{error}</p>}
      <div className="frage-fuss">
        {at > 0 && <Button variant="ghost" size="sm" disabled={blocked} onClick={() => setAt(at - 1)}><ArrowLeft aria-hidden="true" />{t("Back")}</Button>}
        <Button variant="ghost" size="sm" disabled={blocked} onClick={() => void proceed({ picked: [t("You decide.")], own: "" })}><Dices aria-hidden="true" />{t("Lukas decides")}</Button>
      </div>
    </section>
  );
}
