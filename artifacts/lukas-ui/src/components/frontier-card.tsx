// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./clarification.css";
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Rocket, X } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { activeLanguage, useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";
import { Button } from "./ui/button";

export type FrontierQuestion = {
  id: string;
  grund: "schwer" | "fehlrunden" | "unfertig" | "lang" | "video";
  /** The model that works without permission. */
  bisher: string;
  /** Newest frontier models of the connected providers, best match first. */
  modelle: Array<{ spec: string; name: string; factor?: number }>;
  status: "offen" | "weiter" | "erlaubt" | "abgelehnt";
  modell?: string;
};

/** Only a well-formed question from the server becomes a card. */
export function frontierQuestion(value: unknown): FrontierQuestion | null {
  const q = value as FrontierQuestion | null;
  return q && typeof q === "object" && typeof q.id === "string" && typeof q.bisher === "string" &&
    ["offen", "weiter", "erlaubt", "abgelehnt"].includes(q.status) && Array.isArray(q.modelle) && q.modelle.length > 0 &&
    q.modelle.every((m) => m && typeof m.spec === "string" && typeof m.name === "string") ? q : null;
}

/** A hard task: may a frontier model take over? One click decides, for this task only. */
export function FrontierCard({ frage: question, conversationId, onEntschieden: onDecided, onSichtbar: onVisible }: {
  frage: FrontierQuestion; conversationId: number; onEntschieden: (question: FrontierQuestion) => void; onSichtbar?: () => void;
}) {
  const { t, locale } = useLanguage();
  const [picked, setPicked] = useState(question.modelle[0].spec);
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
  const heading = {
    schwer: t("This is a demanding task. May I use a frontier model for it?"),
    fehlrunden: t("I am stuck with {model}. May I use a frontier model?", names),
    unfertig: t("{model} did not get this finished. May I use a frontier model?", names),
    lang: t("This takes longer than expected with {model}. May I use a frontier model?", names),
    video: t("I need a frontier model for the video. Which one may I use?"),
  }[question.grund] ?? t("This is a demanding task. May I use a frontier model for it?");
  const price = (factor?: number) => factor && factor > 1
    ? t("About {n} times the price of {model}", { n: factor.toLocaleString(locale), ...names }) : t("Costs more than {model}", names);

  return (
    <section className="frage-karte" aria-label={heading} aria-busy={!!sending}>
      <div className="frage-kopf"><span>{t("Lukas asks you")}</span></div>
      <h3>{heading}</h3>
      <div className="frage-antworten" role="radiogroup" aria-label={t("Frontier model")}>
        {question.modelle.map((m, i) => (
          <button key={m.spec} type="button" role="radio" aria-checked={picked === m.spec} disabled={!!sending} onClick={() => setPicked(m.spec)}>
            <span className="frage-nummer">{picked === m.spec ? <Check aria-hidden="true" /> : i + 1}</span>
            <span className="frage-wort"><b>{m.name}</b><small>{price(m.factor)}</small></span>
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
