// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n";
type Mic = {
  lang: string;
  continuous: boolean;
  start(): void;
  abort(): void;
  onend: () => void;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
};
export default function Desktop() {
  const { t } = useLanguage();
  const [pair, setPair] = useState({ key: "", code: "" });
  const [ai, setAI] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [listening, setListening] = useState(false);
  const mic = useRef<Mic | null>(null);
  async function api(path: string, cmd = "") {
    const response = await fetch("/api/shadow/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + localStorage.getItem("lukas_token"),
      },
      body: JSON.stringify({ key: pair.key, cmd, ai: path === "start" && ai }),
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  useEffect(() => {
    if (!pair.key) return;
    let live = true;
    const timer = setInterval(() => {
      void api("status")
        .then((v) => {
          if (live) setReady(v.ready);
        })
        .catch(() => {
          if (live) {
            setReady(false);
            mic.current?.abort();
          }
        });
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
      mic.current?.abort();
    };
  }, [pair.key]);
  async function send(cmd: string) {
    try {
      const v = await api("send", cmd);
      if (v.closed) {
        setPair({ key: "", code: "" });
        setReady(false);
        setMessage(t("Kopplung beendet"));
        return;
      }
      setMessage(t("Anfrage weitergeleitet. Ausführung am PC prüfen."));
    } catch {
      setMessage(t("Übertragung fehlgeschlagen. Auf Shadow prüfen."));
    }
  }
  function listen() {
    if (listening) {
      mic.current?.abort();
      return;
    }
    const w = window as unknown as Record<string, new () => Mic>;
    try {
      const m = new (w.SpeechRecognition || w.webkitSpeechRecognition)();
      mic.current = m;
      m.lang = "de-DE";
      m.continuous = true;
      m.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++)
          if (e.results[i].isFinal)
            void send(e.results[i][0].transcript.trim());
      };
      m.onend = () => setListening(false);
      m.start();
      setListening(true);
    } catch {
      setMessage(t("Spracherkennung nicht verfügbar"));
    }
  }
  return (
    <main className="p-6 max-w-xl mx-auto space-y-4">
      <h1 className="text-2xl">Shadow PC</h1>
      <p>
        {t(
          "Nur mit deinem eigenen PC koppeln. Programmstarts und Fensteraktionen am PC bestätigen. Gesprochene Befehle sind auf Deutsch. Der Browser kann Sprache online verarbeiten.",
        )}
      </p>
      {!pair.key ? (
        <>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={ai}
              onChange={(e) => setAI(e.target.checked)}
            />
            {t(
              "Use my configured fast model for up to 10 requests. May incur charges. Send command text only. Allow new text files in the local workspace.",
            )}
          </label>
          <button
            className="rounded-full bg-primary text-primary-foreground px-5 py-3"
            onClick={() =>
              void api("start")
                .then(setPair)
                .catch(() => setMessage(t("Desktop-Dienst nicht verfügbar")))
            }
          >
            {t("Kopplung starten")}
          </button>
        </>
      ) : (
        <>
          <p>
            {ready
              ? t("PC bereit")
              : location.origin +
                " · " +
                pair.code +
                " · " +
                t("90 Sekunden gültig")}
          </p>
          <button disabled={!ready && !listening} onClick={listen}>
            {listening ? t("Mikrofon aus") : t("Mikrofon starten")}
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const field = e.currentTarget.elements.namedItem(
                "cmd",
              ) as HTMLInputElement;
              if (!ready) return;
              void send(field.value);
              field.value = "";
            }}
          >
            <input
              name="cmd"
              placeholder={t("Lukas öffne Rechner")}
              className="border rounded p-2 bg-transparent"
            />
            <button disabled={!ready}>{t("Senden")}</button>
          </form>
          <button
            className="text-red-500"
            onClick={() => {
              mic.current?.abort();
              void send("Stopp");
            }}
          >
            {t("Verbindung beenden")}
          </button>
        </>
      )}
      <p>{message}</p>
    </main>
  );
}
