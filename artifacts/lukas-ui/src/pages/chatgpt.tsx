// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useEffect, useRef } from "react";
import { takePlanDraft } from "@/components/chat-options";
import { Plug } from "lucide-react";
import { Card, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";

import { Link } from "wouter";
import {
  planPreference,
  preference,
  previous,
  readSession,
  store,
  type Session,
} from "@/lib/plan-session";
type Status = {
  online: boolean;
  models: string[];
  remaining: number;
  job?: { id: string; model: string; state: string; text?: string };
};
export default function ChatGPTPlan() {
  const { sprache } = useLanguage();
  const tr = (de: string, en: string) => (sprache === "de" ? de : en);
  const [session, setSession] = useState(readSession);
  const [status, setStatus] = useState<Status>();
  const [model, setModel] = useState("");
  const [automatic, setAutomatic] = useState(planPreference);
  const [task, setTask] = useState("");
  useEffect(() => {
    const draft = takePlanDraft();
    if (draft) setTask(draft);
  }, []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [update, setUpdate] = useState(0);
  const submitting = useRef(false);
  const job = status?.job;
  const active = job?.state === "queued" || job?.state === "running";
  const pairing = session?.code
    ? location.origin + "/chatgpt#" + session.code
    : "";
  function remember(v: Session | null) {
    if (v) sessionStorage.setItem(store, JSON.stringify(v));
    else sessionStorage.removeItem(store);
    setSession(v);
  }
  useEffect(() => {
    if (!session) return;
    let live = true;
    let timer: number;
    async function load() {
      try {
        const next = await api<Status>("/plan/status", {
          body: { key: session!.key },
        });
        if (!live) return;
        setStatus(next);
        if (next.job && !["running", "queued"].includes(next.job.state))
          sessionStorage.setItem(previous, next.job.id);
        if (next.models.length && session?.code) remember({ key: session.key });
        setModel((m) => (next.models.includes(m) ? m : next.models[0] || ""));
      } catch (e) {
        if (!live) return;
        if (e instanceof Error && e.message === "HTTP 403") {
          remember(null);
          setStatus(undefined);
          setError(
            tr(
              "Verbindung abgelaufen. Bitte erneut koppeln.",
              "Session expired. Pair again.",
            ),
          );
          return;
        }
        setStatus(undefined);
      }
      if (live) timer = window.setTimeout(load, 4000);
    }
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [session, update, sprache]);
  async function act(op: string) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (op === "start") {
        const s = await api<Session>("/plan/start", { body: {} });
        setCopied(false);
        sessionStorage.removeItem(previous);
        remember(s);
      } else if (op === "automatic") {
        const requested = automatic ? null : model;
        if (session) {
          const result = await api<{ automatic: string | null }>(
            "/plan/automatic",
            {
              body: { key: session.key, model: requested },
            },
          );
          if (result.automatic !== requested) throw new Error();
        }
        if (requested) sessionStorage.setItem(preference, requested);
        else sessionStorage.removeItem(preference);
        setAutomatic(requested);
      } else {
        await api("/plan/" + op, {
          body:
            op === "submit"
              ? {
                  key: session?.key,
                  id: crypto.randomUUID(),
                  model: automatic || model,
                  prompt: task.trim(),
                }
              : { key: session?.key, id: job?.id },
        });
        if (op === "disconnect") {
          sessionStorage.removeItem(preference);
          sessionStorage.removeItem(previous);
          setAutomatic(null);
          remember(null);
          setStatus(undefined);
          setModel("");
          setTask("");
        }
        if (op === "submit") {
          setTask("");
          setStatus(undefined);
        }
      }
    } catch (e) {
      setError(
        e instanceof Error && e.message === "HTTP 412"
          ? tr(
              "Der Datenschutzmodus erlaubt keine direkte Verbindung zu OpenAI.",
              "The privacy mode blocks direct OpenAI requests.",
            )
          : e instanceof Error && e.message === "HTTP 400"
            ? tr(
                "Eingabe prüfen. Keine Zugangsdaten, Konto- oder Kartennummern senden.",
                "Check your input. Do not send credentials, bank or card details.",
              )
            : tr(
                "Aktion nicht bestätigt. Status vor einem neuen Versuch prüfen.",
                "Action unconfirmed. Check status before trying again.",
              ),
      );
    } finally {
      setUpdate((x) => x + 1);
      setBusy(false);
      submitting.current = false;
    }
  }
  const states: Record<string, string> = {
    queued: tr("Wartet auf dein Gerät", "Waiting for device"),
    running: tr("In Arbeit", "In progress"),
    done: tr("Fertig", "Completed"),
    blocked: tr("Durch Sicherheitsprüfung gestoppt", "Stopped by safety check"),
    limit: tr(
      "Pausiert. Prüfe deine Limits in ChatGPT unter Nutzung.",
      "Paused. Check Usage in ChatGPT.",
    ),
    cancelled: tr("Abgebrochen", "Cancelled"),
    failed: tr(
      "Keine vollständige Antwort erhalten",
      "No complete response received",
    ),
    interrupted: tr(
      "Verbindung unterbrochen. Kein automatischer Neustart.",
      "Connection lost. No automatic retry.",
    ),
  };
  return (
    <Page
      icon={Plug}
      titel={tr("ChatGPT-Abo", "ChatGPT plan")}
      unterzeile={tr(
        "Textaufträge mit deinem eigenen Kontingent",
        "Text tasks using your own allowance",
      )}
    >
      <Card className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {tr(
            "Du kannst einzelne Aufträge starten oder die Automatik im Chat einschalten. Kein API-Ersatz bei einem Limit. In ChatGPT können freigegebene Zusatzguthaben verbraucht werden.",
            "Run individual tasks or enable automatic routing in chat. No API fallback at a limit. ChatGPT may use credits if enabled.",
          )}
        </p>
        {automatic && !session && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => act("automatic")}
          >
            {tr("Pausierte Automatik ausschalten", "Turn off paused routing")}
          </Button>
        )}
        {!session && (
          <>
            <p>
              {tr(
                "Öffne L.U.K.A.S. Connect auf deinem eigenen Rechner. Das Dashboard kann auf deinem Handy bleiben. Du benötigst ein berechtigtes ChatGPT-Konto.",
                "Open L.U.K.A.S. Connect on your own computer. Keep the dashboard on your phone. You need an eligible ChatGPT account.",
              )}
            </p>
            <a
              className="block underline text-sm"
              href="https://github.com/issahareb/Lukas_autonom/tree/main/services/chatgpt"
              target="_blank"
              rel="noreferrer"
            >
              {tr(
                "Einrichtung für Windows, macOS und Linux",
                "Setup for Windows, macOS and Linux",
              )}
            </a>
            <Button disabled={busy || !!automatic} onClick={() => act("start")}>
              {tr("Kopplung starten", "Start pairing")}
            </Button>
          </>
        )}
        {pairing && (
          <>
            <p>
              {tr(
                "Füge diesen privaten Kopplungstext innerhalb von 5 Minuten in Connect ein. Bestätige deine Lukas-Adresse und melde dich bei OpenAI an. Teile den Text mit niemandem.",
                "Paste this private pairing text into Connect within 5 minutes. Verify your Lukas address and sign in with OpenAI. Keep it private.",
              )}
            </p>
            <code className="block break-all select-all rounded-xl bg-muted p-3">
              {pairing}
            </code>
            <Button
              variant="outline"
              onClick={() =>
                navigator.clipboard
                  .writeText(pairing)
                  .then(() => setCopied(true))
                  .catch(() =>
                    setError(tr("Bitte manuell kopieren.", "Copy manually.")),
                  )
              }
            >
              {copied ? tr("Kopiert", "Copied") : tr("Kopieren", "Copy")}
            </Button>
          </>
        )}
        {session && !pairing && (
          <>
            <p role="status">
              {status?.online
                ? tr("Verbunden", "Connected")
                : tr("Verbindung wird geprüft …", "Checking connection …")}{" "}
              {status && " · " + status.remaining + "/10"}
            </p>
            <label className="block">
              {tr("Modell", "Model")}
              <select
                className="block w-full bg-background rounded-xl border p-3 mt-2"
                disabled={!!automatic || busy}
                value={automatic || model}
                onChange={(e) => setModel(e.target.value)}
              >
                {status?.models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <div className="rounded-xl border p-3 space-y-2">
              <label className="flex items-center gap-3 font-medium [overflow-wrap:anywhere]">
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={!!automatic}
                  disabled={
                    busy ||
                    (!automatic &&
                      (!status?.online ||
                        !model ||
                        !status.remaining ||
                        job?.state === "limit"))
                  }
                  onChange={() => act("automatic")}
                />
                {tr("Abo-Automatik im Chat", "Automatic plan routing in chat")}
              </label>
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {tr(
                  "In diesem Tab sendet der Chat bei „Auto“ geeignete Texte direkt über Connect an OpenAI. Nur die aktuelle Eingabe, ohne Verlauf. Prüfe vor dem Senden die Anzeige im Chat. Andere Nachrichten brauchen deine Bestätigung. Der nächste Auftrag ersetzt das Ergebnis.",
                  "In this tab, Auto sends suitable chat texts through Connect to OpenAI. Only the current input, without history. Check the route before sending. Other messages ask for confirmation. The next task replaces the result.",
                )}
              </p>
              {automatic && (
                <p className="text-sm [overflow-wrap:anywhere]">
                  {automatic} ·{" "}
                  <Link href="/chat" className="underline">
                    {tr("Zum Chat", "Go to chat")}
                  </Link>
                </p>
              )}
            </div>
            <label className="block">
              {tr("Auftrag", "Task")}
              <Textarea
                className="mt-2"
                placeholder={tr(
                  "Erstelle aus diesen Stichpunkten ein Angebot …",
                  "Draft a proposal based on these notes …",
                )}
                rows={5}
                value={task}
                maxLength={32000}
                onChange={(e) => setTask(e.target.value)}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              {tr(
                "Nur der eingegebene Text geht über deine Lukas-Installation und Connect an OpenAI. Keine Dateien, Werkzeuge oder früheren Chats. Lass diesen Tab für das Ergebnis geöffnet. Lass Connect geöffnet. Das Ergebnis bleibt bis zum Trennen, Serverneustart oder Sitzungsende im Speicher und wird beim nächsten Auftrag ersetzt.",
                "Only the entered text goes through your Lukas installation and Connect to OpenAI. No files, tools or past chats. Keep this tab for the result. Leave Connect open. Results stay in memory until disconnect, server restart or session expiry and are replaced on the next task.",
              )}
            </p>
            {active ? (
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => act("cancel")}
              >
                {tr("Abbrechen", "Cancel")}
              </Button>
            ) : (
              <Button
                disabled={
                  busy ||
                  !model ||
                  !task.trim() ||
                  !status?.online ||
                  !status.remaining ||
                  job?.state === "limit"
                }
                onClick={() => act("submit")}
              >
                {tr("Mit Abo starten", "Run with plan")}
              </Button>
            )}
            {job && (
              <section aria-live="polite" className="space-y-3">
                <strong>
                  {states[job.state]} · {job.model}
                </strong>
                {job.text && (
                  <>
                    <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {job.text}
                    </div>
                    <Button
                      variant="outline"
                      onClick={() =>
                        navigator.clipboard
                          .writeText(job.text!)
                          .catch(() =>
                            setError(
                              tr("Bitte manuell kopieren.", "Copy manually."),
                            ),
                          )
                      }
                    >
                      {tr("Ergebnis kopieren", "Copy result")}
                    </Button>
                  </>
                )}
              </section>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {session && (
          <div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => act("disconnect")}
            >
              {tr(
                "Trennen und Ergebnis löschen",
                "Disconnect and clear result",
              )}
            </Button>
          </div>
        )}
      </Card>
    </Page>
  );
}
