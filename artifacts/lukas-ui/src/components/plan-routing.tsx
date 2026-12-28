// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { standalonePlanText } from "@workspace/lukas-core/agent/plan-routing";
import { useLanguage } from "@/lib/i18n";
import {
  localBriefing,
  planPreference,
  previous,
  readSession,
} from "@/lib/plan-session";
import { api } from "@/lib/lukas-api";
import { readDraft, saveDraft } from "@/lib/chat-draft";

export function usePlanRouting(
  input: string,
  conversation: number | null,
  needsContext: boolean,
) {
  const { sprache } = useLanguage();
  const tr = (de: string, en: string) => (sprache === "de" ? de : en);
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sending = useRef(false);
  const current = useRef(conversation);
  useEffect(() => {
    current.current = conversation;
    setError(false);
    return () => {
      current.current = null;
    };
  }, [conversation]);
  const model = planPreference();
  const local = localBriefing(input);
  const eligible = model && !needsContext && standalonePlanText(input);
  async function submit(normal: () => void) {
    if (sending.current || !conversation) return;
    if (!model || local) return normal();
    if (!eligible) {
      if (
        window.confirm(
          tr(
            "Für diese Nachricht ist der normale Lukas-Chat vorgesehen. Dabei können API-Kosten entstehen. Einmal fortfahren?",
            "This message needs regular Lukas chat. API costs may apply. Continue once?",
          ),
        )
      )
        normal();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(false);
    try {
      const session = readSession();
      if (!session?.key || session.code || model !== planPreference())
        throw new Error();
      const id = crypto.randomUUID();
      const result = await api<{ id: string }>("/plan/dispatch", {
        signal: AbortSignal.timeout(15000),
        body: {
          key: session.key,
          model,
          prompt: input.trim(),
          id,
          previous: sessionStorage.getItem(previous),
        },
      });
      if (result.id !== id) throw new Error();
      if (readDraft(conversation) === input) saveDraft(conversation, "");
      if (current.current === conversation) navigate("/chatgpt");
    } catch {
      if (current.current === conversation) setError(true);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const label = error
    ? tr(
        "Abo-Auftrag unbestätigt. Erst Status prüfen. Keine API verwendet.",
        "Plan task unconfirmed. Check status first. No API used.",
      )
    : busy
      ? tr("Übergabe ans Abo …", "Sending to plan …")
      : local
        ? tr("Tagesübersicht · ohne Modell", "Daily briefing · no model")
        : !input.trim()
          ? tr("ChatGPT-Abo · Automatik", "ChatGPT plan · automatic")
          : eligible
            ? tr(
                "ChatGPT-Abo · nur dieser Text, ohne Verlauf",
                "ChatGPT plan · this text only, no history",
              )
            : tr(
                "Lukas · fragt vor möglicher API-Nutzung",
                "Lukas · asks before possible API use",
              );
  const hint = model && (
    <div
      role={error ? "alert" : "status"}
      className="mb-2 text-center text-sm [overflow-wrap:anywhere]"
    >
      <Link href="/chatgpt" className="underline underline-offset-2">
        {label}
      </Link>
    </div>
  );
  return { submit, busy, hint };
}
