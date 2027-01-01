// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./clarification.css";
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Rocket, X } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { activeLanguage, useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";
import { BrowserCard } from "./browser-card";
import { Button } from "./ui/button";

const actionTokens = { "skill-transfer": "transfer:", "skill-install": "install:", "chat-action": "action:",
  "form-fill": "fill:", "form-submit": "submit:", "form-live": "live:", "browser-help": "return:" } as const;
type ActionKind = keyof typeof actionTokens;
const isAction = (value:string): value is ActionKind => Object.hasOwn(actionTokens,value);

export type FrontierQuestion = {
  id: string;
  grund: "schwer" | "fehlrunden" | "unfertig" | "lang" | "video" | "knapp" | ActionKind;
  bis?: string;
  /** The model that works without permission. */
  bisher: string;
  /** Newest frontier models of the connected providers, best match first. */
  modelle: Array<{ spec: string; name: string }>;
  status: "offen" | "weiter" | "erlaubt" | "abgelehnt";
  modell?: string;
};

/** Only a well-formed question from the server becomes a card. */
export function frontierQuestion(value: unknown): FrontierQuestion | null {
  const q = value as FrontierQuestion | null;
  return q && typeof q === "object" && typeof q.id === "string" && typeof q.bisher === "string" &&
    ["offen", "weiter", "erlaubt", "abgelehnt"].includes(q.status) && Array.isArray(q.modelle) &&
    (isAction(q.grund) ? q.modelle.length === 0 && !!q.bis && Number.isFinite(Date.parse(q.bis)) : q.modelle.length > 0) &&
    q.modelle.every((m) => m && typeof m.spec === "string" && typeof m.name === "string") ? q : null;
}

/** A hard task: may a frontier model take over? One click decides, for this task only. */
export function FrontierCard({ frage: question, conversationId, onEntschieden: onDecided, onSichtbar: onVisible }: {
  frage: FrontierQuestion; conversationId: number; onEntschieden: (question: FrontierQuestion) => void; onSichtbar?: () => void;
}) {
  const { t } = useLanguage();
  const kind = isAction(question.grund) ? question.grund : null;
  const [model, setPicked] = useState(question.modelle[0]?.spec ?? "");
  const picked = kind ? actionTokens[kind] + question.id : model;
  const [sending, setSending] = useState<"ja" | "nein" | null>(null);
  const [error, setError] = useState("");
  const visible = useRef(onVisible);
  visible.current = onVisible;
  useEffect(() => { visible.current?.(); }, [question.id, question.status]);

  async function decide(allow: boolean) {
    setSending(allow ? "ja" : "nein"); setError("");
    try {
      const answer = await api<{ karte: unknown }>(`/anthropic/conversations/${conversationId}/frontier`, {
        body: { karte: question.id, erlauben: allow, sprache: activeLanguage(), ...(allow ? { modell: picked } : {}) },
      });
      onDecided(frontierQuestion(answer.karte) ?? { ...question, status: allow ? "erlaubt" : "abgelehnt", ...(allow ? { modell: picked } : {}) });
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setSending(null); }
  }

  if (kind === "browser-help") {
    if (question.status !== "offen") return null;
    const session="cloud-"+question.id;
    return <div>
      <BrowserCard sitzung={session} uebergabe={{surface:"lukas-browser",id:question.id,conversationId,
        sitzung:session,grund:question.bisher,art:"angaben"}} onFertig={()=>void decide(true)} onSichtbar={onVisible}/>
      <Button variant="outline" disabled={!!sending} onClick={()=>void decide(false)}>{t("Cancel")}</Button>
      {error && <p role="alert">{error}</p>}
    </div>;
  }
  if (kind) {
    if (question.status !== "offen") return <p role="status">{question.status === "erlaubt"
      ? t("Permission recorded. Awaiting the result.") : t("Action declined.")}</p>;
    const [title, button] = {
      "skill-install": [t("Install this software on your cloud computer?"), t("Install once")],
      "skill-transfer": [t("Share this data with the indicated service?"), t("Share once")],
      "chat-action": [t("Allow this change?"), t("Allow once")],
      "form-live": [t("Enter these values on the live page?"), t("Fill in once")],
      "form-fill": [t("Fill in this form without submitting it?"), t("Fill in once")],
      "form-submit": [t("Submit this form?"), t("Submit once")],
    }[kind];
    return <section className="frage-karte" aria-busy={!!sending}>
      <h3>{title}</h3>
      {kind==="form-live" && <p>{t("The site may save values as soon as they are entered. You control the final click.")}</p>}
      <pre dir="ltr" className="whitespace-pre-wrap break-words text-sm">{question.bisher}</pre>
      <div className="frontier-knoepfe">
        <Button disabled={!!sending || Date.parse(question.bis ?? "") <= Date.now()} onClick={() => void decide(true)}>{button}</Button>
        <Button variant="outline" disabled={!!sending} onClick={() => void decide(false)}>{t("Deny")}</Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>;
  }
  const video = question.grund === "video";
  if (question.status === "erlaubt" || question.status === "abgelehnt") {
    const name = question.modelle.find((m) => m.spec === question.modell)?.name;
    return (
      <p role="status" className="frontier-fertig">
        {question.status === "erlaubt" ? <Rocket size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
        {question.status === "erlaubt" ? t("{model} takes over this task.", { model: name ?? question.modelle[0].name })
          : video ? t("No video model. You get the script.") : t("I continue with {model}.", { model: question.bisher })}
      </p>
    );
  }
  const names = { model: question.bisher };
  const headings: Partial<Record<FrontierQuestion["grund"],string>> = {
    knapp: t("Use a stronger model with the remaining allowance?"),
    schwer: t("This is a demanding task. May I use a frontier model for it?"),
    fehlrunden: t("I am stuck with {model}. May I use a frontier model?", names),
    unfertig: t("{model} did not get this finished. May I use a frontier model?", names),
    lang: t("This takes longer than expected with {model}. May I use a frontier model?", names),
    video: t("I need a frontier model for the video. Which one may I use?"),
  };
  const heading = headings[question.grund] ?? t("This is a demanding task. May I use a frontier model for it?");

  return (
    <section className="frage-karte" aria-label={heading} aria-busy={!!sending}>
      <div className="frage-kopf"><span>{t("Lukas asks you")}</span></div>
      <h3>{heading}</h3>
      <div className="frage-antworten" role="radiogroup" aria-label={t("Frontier model")}>
        {question.modelle.map((m, i) => (
          <button key={m.spec} type="button" role="radio" aria-checked={picked === m.spec} disabled={!!sending} onClick={() => setPicked(m.spec)}>
            <span className="frage-nummer">{picked === m.spec ? <Check aria-hidden="true" /> : i + 1}</span>
            <span className="frage-wort"><b>{m.name}</b></span>
            {i === 0 && question.modelle.length > 1 && <em>{t("Recommended")}</em>}
          </button>
        ))}
      </div>
      <div className="frontier-knoepfe">
        <Button disabled={!!sending} onClick={() => void decide(true)}>{sending === "ja" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />} {t("Allow for this one")}</Button>
        <Button variant="outline" disabled={!!sending} onClick={() => void decide(false)}>{sending === "nein" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />} {t("Deny")}</Button>
      </div>
      {error && <p role="alert" className="frage-fehler">{error}</p>}
      <p className="frontier-hinweis">
        {video ? t("Without your permission there is no video, only the script.")
          : question.status === "weiter" ? t("I am already working with {model}. You can still switch.", names)
            : t("If you decline or do not answer within two minutes, I continue with {model}.", names)}
      </p>
    </section>
  );
}
