// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT, useSprache as useLanguage } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Phone, PhoneIncoming, PhoneOutgoing, Plus, Trash2, ShieldAlert, MessageSquare, Send, Search, Settings2, ChevronRight, AudioLines } from "lucide-react";
import { LiveMithoeren as LiveMonitor } from "@/components/call-monitor";
import { Seite as Page } from "@/components/page";
import { TelefonAnleitung as PhoneGuide } from "@/components/phone-guide";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Tier = "privat" | "oeffentlich" | "gesperrt";

type Number = {
  id: number;
  nummer: string;
  name: string;
  stufe: Tier;
  darfAngerufenWerden: boolean;
  mithoerenZustimmung: boolean;
  mithoerenQuelle: string;
  mithoerenBestaetigtAm: string | null;
  aufnahmeZustimmung: boolean;
  aufnahmeQuelle: string;
  aufnahmeBestaetigtAm: string | null;
  notiz: string;
  zuletztGesehen: string | null;
};

type Call = {
  id: number;
  richtung: "eingehend" | "ausgehend";
  nummer: string;
  ergebnis: string;
  stufe: string;
  anlass: string;
  detail?: string;
  dauer?: number | null;
  mithoerenZustimmung?: boolean;
  aufnahmeStatus?: string;
  aufnahmeDauer?: number | null;
  createdAt: string;
};

type TwilioStand = {
  nummern: Array<{ nummer: string; name: string }>;
  trunk: string | null;
  origination: string[];
  amTrunk: string[];
  ziel: string | null;
};

type Answer = {
  nummern: Number[];
  anrufe: Call[];
  bereit: { webhook: boolean; anrufen: boolean };
  anbieter?: "twilio" | "telnyx";
};

const TIER: Record<Tier, { label: string; cls: string; hilfe: string }> = {
  privat: {
    label: "PRIVAT",
    cls: "bg-[var(--ok-soft)] text-[color:var(--ok)]",
    hilfe: "Voller Lukas mit Gedächtnis, Zielen und Tagebuch. Nur für dich.",
  },
  oeffentlich: {
    label: "ÖFFENTLICH",
    cls: "bg-secondary text-muted-foreground",
    hilfe: "Derselbe Lukas wie auf der Webseite. Nichts Privates.",
  },
  gesperrt: {
    label: "GESPERRT",
    cls: "bg-[var(--bad-soft)] text-[color:var(--bad)]",
    hilfe: "Wird abgewiesen, bevor überhaupt eine Sitzung entsteht.",
  },
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}/api/lukas/telefon${path}`, {
    ...init,
    headers: { ...authHeaders(), "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.status === 204 ? null : res.json();
}

/** +49 151 12345678 — only for display, stored are pure digits. */
function showNumber(numbers: string): string {
  if (numbers.length < 7) return "+" + numbers;
  return `+${numbers.slice(0, 2)} ${numbers.slice(2, 5)} ${numbers.slice(5)}`;
}

function RecordingConsent({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const t = useT();
  return <label className="mt-3 flex flex-col gap-1 text-sm">
    <span>{t("Consent to call recording")}</span>
    <select value={value} disabled={disabled} onChange={e => onChange(e.target.value)}
      className="h-10 w-full min-w-0 rounded-xl bg-secondary px-3 text-sm">
      <option value="">{t("No consent recorded")}</option>
      <option value="email">{t("Yes, by email")}</option>
      <option value="homepage">{t("Yes, via website")}</option>
      <option value="bestaetigt">{t("Yes, confirmed another way")}</option>
    </select>
    <span className="text-xs text-muted-foreground">{t("With prior consent, outgoing Telnyx calls are recorded without a further announcement.")}</span>
  </label>;
}

function MonitorConsent({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const t = useT();
  return <label className="mt-3 flex flex-col gap-1 text-sm">
    <span>{t("Written consent to live listening")}</span>
    <select value={value} disabled={disabled} onChange={e => onChange(e.target.value)} className="h-10 w-full min-w-0 rounded-xl bg-secondary px-3 text-sm">
      <option value="">{t("No consent recorded")}</option>
      <option value="email">{t("Yes, in writing by email")}</option>
      <option value="homepage">{t("Yes, in writing via website")}</option>
      <option value="schriftlich">{t("Yes, in writing by another method")}</option>
    </select>
    <span className="text-xs text-muted-foreground">{t("Applies to future outgoing Telnyx calls. Listen to both sides live without using your microphone. This permission is separate from call recording.")}</span>
  </label>;
}

function Recording({ anruf: call }: { anruf: Call }) {
  const t = useT();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorValue, setErrorValue] = useState("");
  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  const loadValue = async () => {
    setBusy(true); setErrorValue("");
    try {
      const res = await fetch(`${BASE}/api/lukas/telefon/anrufe/${call.id}/aufnahme`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t("Could not load recording."));
      setBlob(await res.blob());
    } catch (err) { setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error")); }
    finally { setBusy(false); }
  };
  if (!call.aufnahmeStatus || call.aufnahmeStatus === "aus") return null;
  if (call.aufnahmeStatus !== "completed") return <p className="text-xs text-muted-foreground">
    {{ angefordert: t("Recording requested, awaiting confirmation"), "in-progress": t("Recording in progress"), absent: t("No recording available") }[call.aufnahmeStatus] ?? t("Recording status unknown")}
  </p>;
  return <div className="w-full space-y-2">
    {url ? <>
      <audio controls src={url} className="h-10 w-full" aria-label={t("Call recording")} />
      <a href={url} download={`anruf-${call.id}.${blob?.type.includes("wav") ? "wav" : "mp3"}`} className="text-xs text-foreground underline">{t("Download recording")}</a>
    </> : <Button variant="secondary" size="sm" disabled={busy} onClick={loadValue}>{busy ? t("Loading recording …") : t("Listen to recording")}{call.aufnahmeDauer != null ? ` · ${call.aufnahmeDauer}s` : ""}</Button>}
    {errorValue && <p role="alert" className="text-xs text-[color:var(--bad)]">{errorValue}</p>}
  </div>;
}

function NumberLine({ eintrag: entry, onChange }: { eintrag: Number; onChange: () => void }) {
  const { t, locale } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [errorValue, setErrorValue] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const patch = async (values: Partial<Number>) => {
    setBusy(true);
    setErrorValue(null);
    try {
      await api(`/${entry.id}`, { method: "PATCH", body: JSON.stringify(values) });
      onChange();
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  /*
   * Goes the same way as Lukas' call — including checking if the number is shared — a button that
   * bypasses the lock that manages the same page would not be a lock.
   */
  const testCall = async () => {
    setBusy(true);
    setErrorValue(null);
    setNotice(null);
    try {
      const r = await api("/testanruf", {
        method: "POST",
        body: JSON.stringify({ nummer: entry.nummer }),
      });
      setNotice(r.meldung ?? t("Call initiated."));
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("Remove {v1} from the list?", { v1: entry.name || showNumber(entry.nummer) }))) return;
    setBusy(true);
    try {
      await api(`/${entry.id}`, { method: "DELETE" });
      onChange();
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
      setBusy(false);
    }
  };

  return <article className="card-soft rounded-2xl p-4">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-medium text-foreground">{(entry.name || "?").slice(0, 1).toLocaleUpperCase("de")}</span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{entry.name || t("Unnamed")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{showNumber(entry.nummer)}</p>
      </div>
      {entry.darfAngerufenWerden && entry.stufe !== "gesperrt" && <Button size="sm" variant="secondary" disabled={busy} onClick={testCall} className="h-11 shrink-0 gap-2" aria-label={t("Test call to {v1}", { v1: entry.name || showNumber(entry.nummer) })}><PhoneOutgoing className="size-4" /><span className="hidden sm:inline">{t("Test call")}</span></Button>}
    </div>
    <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
      <span className={`rounded-full px-2 py-1 ${TIER[entry.stufe].cls}`}>{({ privat: t("Personal #2"), oeffentlich: t("Public"), gesperrt: t("Blocked") })[entry.stufe]}</span>
      {entry.aufnahmeZustimmung && <span className="rounded-full bg-secondary/60 px-2 py-1">{t("Recording allowed")}</span>}
      {entry.mithoerenZustimmung && <span className="rounded-full bg-secondary/60 px-2 py-1">{t("Live listening allowed")}</span>}
    </div>
    <details className="group mt-1">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">{t("Edit contact")} <ChevronRight className="size-4 transition-transform group-open:rotate-90" /></summary>
      {entry.notiz && <p className="break-words text-sm text-muted-foreground">{entry.notiz}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(Object.keys(TIER) as Tier[]).map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            onClick={() => patch({ stufe: s })}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              entry.stufe === s ? TIER[s].cls : "bg-secondary/50 text-muted-foreground hover:bg-secondary"
            }`}
          >
            {t(TIER[s].label)}
          </button>
        ))}

        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={entry.darfAngerufenWerden}
            disabled={busy}
            onChange={(e) => patch({ darfAngerufenWerden: e.target.checked })}
          />
          {t("Lukas may call this number")}
        </label>
      </div>

      <p className="mt-2 text-xs text-muted-foreground">{t(TIER[entry.stufe].hilfe)}</p>
      <MonitorConsent value={entry.mithoerenZustimmung ? entry.mithoerenQuelle || "schriftlich" : ""} disabled={busy}
        onChange={source => patch({ mithoerenZustimmung: Boolean(source), mithoerenQuelle: source })} />
      <RecordingConsent value={entry.aufnahmeZustimmung ? entry.aufnahmeQuelle || "bestaetigt" : ""} disabled={busy}
        onChange={source => patch({ aufnahmeZustimmung: Boolean(source), aufnahmeQuelle: source })} />
      {entry.aufnahmeZustimmung && entry.aufnahmeBestaetigtAm && <p className="mt-1 text-xs text-muted-foreground">
        {t("Recorded on")} {new Date(entry.aufnahmeBestaetigtAm).toLocaleDateString(locale)}
      </p>}


      <Button variant="ghost" size="sm" onClick={remove} disabled={busy} className="mt-3 gap-2 text-[color:var(--bad)]"><Trash2 className="size-4" /> {t("Remove contact")}</Button>
    </details>
    {notice && <p role="status" className="mt-2 text-xs text-[color:var(--ok)]">{notice}</p>}
    {errorValue && <p role="alert" className="mt-2 text-xs text-[color:var(--bad)]">{errorValue}</p>}
  </article>;
}

/*
 * The server does the three steps — Trunk, Origination, Number — and it has the access data as an
 * environment variable anyway, so they don't have to go to a terminal or a chat.
 */
function Setup({ onChange }: { onChange: () => void }) {
  const t = useT();
  const [stand, setStand] = useState<TwilioStand | null>(null);
  const [errorValue, setErrorValue] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const loadValue = useCallback(async () => {
    try {
      setStand(await api("/twilio"));
      setErrorValue(null);
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Twilio unavailable"));
    }
  }, []);

  useEffect(() => {
    void loadValue();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void loadValue(); }, 4000);
    return () => clearInterval(timer);
  }, [loadValue]);

  const configure = async (number: string) => {
    setBusy(true);
    setErrorValue(null);
    setSteps([]);
    try {
      const r = await api("/einrichten", { method: "POST", body: JSON.stringify({ nummer: number }) });
      setSteps(r.schritte ?? []);
      await loadValue();
      onChange();
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  if (errorValue && !stand) {
    return (
      <div className="card-soft rounded-3xl p-5 text-sm">
        <p className="font-medium">Twilio</p>
        <p className="mt-1 text-muted-foreground">{errorValue}</p>
      </div>
    );
  }
  if (!stand) return null;

  const done = stand.ziel !== null && stand.origination.includes(stand.ziel) && stand.amTrunk.length > 0;

  return (
    <div className="card-soft rounded-3xl p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <PhoneIncoming className="size-4" /> {t("Incoming calls")}
      </h2>

      {done ? (
        <p className="mt-2 text-sm text-[color:var(--ok)]">
          {t("Configured. Calls to")} {stand.amTrunk.join(", ")} {t("reach Lukas.")}
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("For calls to reach Lukas, connect the number to a trunk pointing to OpenAI. One click sets up both.")}
        </p>
      )}

      <div className="mt-4 space-y-2">
        {stand.nummern.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t("Your Twilio account has no number yet. You need one for incoming calls. Lukas can call you once TWILIO_NUMMER is set.")}
          </p>
        )}
        {stand.nummern.map((n) => {
          const on = stand.amTrunk.includes(n.nummer);
          return (
            <div key={n.nummer} className="flex items-center gap-3 rounded-2xl bg-muted/60 px-3.5 py-2.5">
              <span className="font-mono text-sm">{n.nummer}</span>
              {on && <span className="rounded bg-[var(--ok-soft)] px-2 py-0.5 text-[0.65rem] text-[color:var(--ok)]">{t("ON TRUNK")}</span>}
              <Button
                size="sm"
                variant={on ? "ghost" : "default"}
                className="ml-auto"
                disabled={busy}
                onClick={() => configure(n.nummer)}
              >
                {on ? t("Check again") : t("Set up")}
              </Button>
            </div>
          );
        })}
      </div>

      {steps.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          {steps.map((s) => (
            <li key={s}>· {s}</li>
          ))}
        </ul>
      )}
      {errorValue && <p className="mt-3 text-sm text-[color:var(--bad)]">{errorValue}</p>}
      {stand.ziel && (
        <p className="mt-3 font-mono text-xs break-all text-muted-foreground">{t("Destination")} {stand.ziel}</p>
      )}
    </div>
  );
}


type TelnyxStatus = {
  nummer: string; status: string; verbunden: boolean; konfiguriert: boolean;
  freigeschaltet: boolean; bereit: boolean; hinweis: string;
};

function TelnyxSetup() {
  const t = useT();
  const [stand, setStand] = useState<TelnyxStatus | null>(null);
  const [errorValue, setErrorValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadValue = useCallback(async () => {
    setBusy(true);
    try { setStand(await api("/telnyx")); setErrorValue(null); }
    catch (err) { setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Telnyx unavailable")); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void loadValue(); }, [loadValue]);
  return <div className="card-soft rounded-3xl p-5 space-y-3">
    <div className="flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-medium"><Phone className="size-4" /> {t("Telnyx · Incoming and outgoing calls")}</h2>
      <Button size="sm" variant="outline" disabled={busy} onClick={loadValue}>{busy ? t("Checking… #2") : t("Check status")}</Button>
    </div>
    {stand && <>
      <p className="font-mono text-sm">{stand.nummer}</p>
      <p className={stand.bereit ? "text-sm text-[color:var(--ok)]" : "text-sm text-[color:var(--warn)]"}>{stand.hinweis}</p>
      <p className="text-sm text-muted-foreground">{t("Configuration")} {stand.konfiguriert ? t("configured") : t("incomplete")} {t("· Number")} {stand.freigeschaltet ? t("active") : t("Activation pending")}</p>
      {!stand.freigeschaltet && <a className="inline-block text-sm underline" href="https://portal.telnyx.com/" target="_blank" rel="noreferrer">{t("Activate number in Telnyx")}</a>}
    </>}
    {errorValue && <p role="alert" className="text-sm text-[color:var(--bad)]">{errorValue}</p>}
  </div>;
}


type SmsLine = {
  id: number;
  richtung: string;
  nummer: string;
  text: string;
  quelle: string;
  status: string;
  preis: string | null;
  createdAt: string;
};

/*
 * Text. It's here, not on its own page: it's the same thing as the phone — a number, a contact, the
 * same block list. Whoever typed here is the operator himself; what Lukas writes on his own needs an
 * approval and then appears in the same list, recognizable by the source.
 */
function SmsArea({ nummern: numbersValue }: { nummern: Number[] }) {
  const { t, locale } = useLanguage();
  const [an, setAn] = useState("");
  const [text, setText] = useState("");
  const [lines, setLines] = useState<SmsLine[]>([]);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorValue, setErrorValue] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadValue = useCallback(async () => {
    try {
      const answer = await fetch(`${BASE}/api/lukas/sms`, { headers: authHeaders() });
      if (!answer.ok) return;
      const dataValue = await answer.json();
      setLines(dataValue.nachrichten ?? []);
      setReady(Boolean(dataValue.bereit));
    } catch {
      /* Die Liste ist Beiwerk; ein Fehler hier darf das Feld nicht blockieren. */
    }
  }, []);

  useEffect(() => {
    void loadValue();
  }, [loadValue]);

  /*
   * The segment number is on the field, not in a footnote. 160 characters is an SMS — but a single
   * emoji or typographical indent switches to Unicode, and then it's 70.
   */
  const GSM7 =
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà" +
    "^{}\\[~]|€";
  const unicode = [...text].some((z) => !GSM7.includes(z));
  const proPart = unicode ? (text.length > 70 ? 67 : 70) : text.length > 160 ? 153 : 160;
  const parts = text.length === 0 ? 0 : Math.ceil(text.length / proPart);

  const send = async () => {
    if (!an.trim() || !text.trim()) return;
    setBusy(true);
    setErrorValue(null);
    setNotice(null);
    try {
      const answer = await fetch(`${BASE}/api/lukas/sms`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ an, text }),
      });
      const dataValue = await answer.json();
      if (!answer.ok) throw new Error(dataValue?.error ?? dataValue?.fehler ?? t("SMS could not be sent"));
      setNotice(t("Sent to {v1}{v2}", { v1: dataValue.nummer, v2: dataValue.preis ? ` · ${dataValue.preis}` : "" }));
      setText("");
      await loadValue();
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("SMS could not be sent"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-soft p-4">
      <div className="mb-3 flex items-center gap-2">
        <MessageSquare className="size-4 text-foreground" />
        <h2 className="font-medium">{t("Write SMS")}</h2>
      </div>

      {!ready && (
        <div className="mb-3 rounded-2xl bg-[var(--warn-soft)] p-3.5 text-sm ring-1 ring-[color:var(--warn-line)]">
          <p className="font-medium text-[color:var(--warn)]">{t("No credentials yet")}</p>
          <p className="mt-1 text-muted-foreground">
            {t("Set")} <code>CLICKSEND_USERNAME</code> {t("and")} <code>CLICKSEND_API_KEY</code>{t(", optionally")}{" "}
            <code>CLICKSEND_ABSENDER</code> {t("as the visible sender.")}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <input
          value={an}
          onChange={(e) => setAn(e.target.value)}
          list="bekannte-nummern"
          placeholder="+49…"
          className="h-10 w-full rounded-full bg-muted/60 px-4 font-mono text-sm outline-none transition-colors focus:bg-muted/60"
        />
        {/* Die eingetragenen Kontakte als Vorschlag — Nummern tippt niemand gern ab. */}
        <datalist id="bekannte-nummern">
          {numbersValue.map((n) => (
            <option key={n.id} value={n.nummer}>
              {n.name || n.nummer}
            </option>
          ))}
        </datalist>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder={t("Keep your text message short and direct.")}
          className="w-full resize-none rounded-2xl bg-muted/60 px-4 py-2.5 text-sm outline-none transition-colors focus:bg-muted/60"
        />

        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {text.length} {t("characters")}
            {parts > 0 && (
              <>
                {" · "}
                <span className={parts > 1 ? "text-[color:var(--warn)]" : ""}>
                  {parts} SMS
                </span>
                {unicode && <span className="text-[color:var(--warn)]"> {t("· Unicode, only 70 characters per segment")}</span>}
              </>
            )}
          </span>
          <Button
            size="sm"
            className="ml-auto gap-2"
            disabled={busy || !an.trim() || !text.trim()}
            onClick={send}
          >
            <Send className="size-4" />
            {t("Send")}
          </Button>
        </div>

        {errorValue && <p className="text-sm text-[color:var(--bad)]">{errorValue}</p>}
        {notice && <p className="text-sm text-[color:var(--ok)]">{notice}</p>}
      </div>

      {lines.length > 0 && (
        <div className="mt-4 space-y-1 border-t border-border pt-3">
          {lines.slice(0, 8).map((z) => (
            <div key={z.id} className="flex items-start gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-secondary/40">
              <span className="font-mono shrink-0">{showNumber(z.nummer)}</span>
              <span className="truncate text-muted-foreground">{z.text}</span>
              <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                {z.quelle === "lukas" && <span className="text-foreground">{t("from Lukas")}</span>}
                <span className={/success/i.test(z.status) ? "" : "text-[color:var(--warn)]"}>{z.status}</span>
                {new Date(z.createdAt).toLocaleString(locale)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type Callback = { id: string; kontakt_id: number | null; faellig_am: string; status: string; ergebnis: string; anruf_status?: string };
function CallbackList({ kontakte: contacts }: { kontakte: Number[] }) {
  const { t, locale } = useLanguage();
  const [rows, setRows] = useState<Callback[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const data = await api("/rueckrufe"); if (!Array.isArray(data)) throw new Error(t("Invalid callback list")); setRows(data); setError(""); }
    catch { setError(t("Callback status is currently unavailable.")); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 5000); return () => window.clearInterval(timer); }, [load]);
  const cancel = async (id: string) => {
    setBusy(id);
    try { await api("/rueckrufe/" + encodeURIComponent(id) + "/stornieren", { method: "POST", body: "{}" }); await load(); }
    catch { setError(t("Cancellation unconfirmed. The job may have started. Check the status.")); }
    finally { setBusy(null); }
  };
  return <section aria-label={t("Scheduled callbacks")} className="space-y-3 rounded-2xl bg-secondary/30 p-4">
    <h2 className="font-medium">{t("Scheduled callbacks")}</h2>
    {error && <p role="alert" className="text-sm text-[color:var(--warn)]">{error}</p>}
    {!rows.length && !error && <p className="text-sm text-muted-foreground">{t("Your saved callbacks appear here.")}</p>}
    {rows.slice(0, 10).map(r => <div key={r.id} className="space-y-1 border-t border-border pt-3 text-sm">
      <p>{contacts.find(k => k.id === r.kontakt_id)?.name || t("Contact")} · {new Date(r.faellig_am).toLocaleString(locale)} · {r.status}</p>
      {r.ergebnis && <p className="break-words text-muted-foreground">{r.ergebnis}</p>}
      {r.anruf_status && <p>{t("Call status")} {r.anruf_status}</p>}
      {r.status === "geplant" && <Button variant="outline" disabled={busy !== null} onClick={() => void cancel(r.id)}>{t("Cancel callback")}</Button>}
    </div>)}
  </section>;
}

export default function PhoneForAgent() {
  const { t, locale } = useLanguage();
  const [dataValue, setData] = useState<Answer | null>(null);
  const [errorValue, setErrorValue] = useState<string | null>(null);
  const emptyContact = { nummer: "", name: "", stufe: "oeffentlich" as Tier, darfAngerufenWerden: false, aufnahmeZustimmung: false, aufnahmeQuelle: "", mithoerenZustimmung: false, mithoerenQuelle: "" };
  const [newValue, setNew] = useState(emptyContact);
  const [busy, setBusy] = useState(false);
  const [area, setArea] = useState("kontakte");
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(8);
  const [dialog, setDialog] = useState<"kontakt" | "sms" | "einrichtung" | null>(null);
  const navigation = useRef<HTMLDivElement>(null);

  const loadValue = useCallback(async () => {
    try {
      const answer = await api("");
      /*
       * `daten.bereit.webhook` and `daten .anrufe.length` reach two levels deep. If one of them is
       * missing — unexpected response, half response, proxy in between — the access and React spawns
       * the whole page: black screen instead of an incomplete list. And that's what happened when
       * you looked through it.
       */
      if (!answer || typeof answer !== "object" || !answer.bereit) {
        throw new Error(t("Unexpected response from the server"));
      }
      setData({ ...answer, nummern: Array.isArray(answer.nummern) ? answer.nummern : [], anrufe: Array.isArray(answer.anrufe) ? answer.anrufe : [] });
      setErrorValue(null);
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Could not load"));
    }
  }, []);

  useEffect(() => {
    void loadValue();
    const timer = window.setInterval(() => { if (!document.hidden) void loadValue(); }, 4000);
    return () => window.clearInterval(timer);
  }, [loadValue]);

  const add = async () => {
    if (!newValue.nummer.trim()) return;
    setBusy(true);
    setErrorValue(null);
    try {
      await api("", { method: "POST", body: JSON.stringify(newValue) });
      setNew(emptyContact);
      setDialog(null);
      setSearch("");
      setArea("kontakte");
      await loadValue();
    } catch (err) {
      setErrorValue(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const change = (value: string) => {
    setArea(value); setSearch(""); setVisible(8);
    navigation.current?.closest(".app-scroll")?.scrollTo?.({ top: 0 });
  };
  const contacts = dataValue?.nummern ?? [];
  const nameFor = (a: Call) => contacts.find(n => n.nummer === a.nummer)?.name || showNumber(a.nummer);
  const matches = (name: string, number: string) => !search.trim() || name.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")) || number.includes(search.replace(/[^0-9]/g, "")) && /[0-9]/.test(search);
  const contactList = contacts.filter(n => matches(n.name, n.nummer));
  const active = (a: Call) => ["gewaehlt", "klingelt", "angenommen", "verbunden"].includes(a.ergebnis);
  const continuous = (dataValue?.anrufe ?? []).filter(active);
  const past = (dataValue?.anrufe ?? []).filter(a => !active(a) && matches(nameFor(a), a.nummer));
  const recordings = (dataValue?.anrufe ?? []).filter(a => a.aufnahmeStatus === "completed");
  const recordingList = recordings.filter(a => matches(nameFor(a), a.nummer));
  const callCard = (a: Call, live = false, recordingOnly = false) => <article key={a.id} className={`card-soft space-y-3 rounded-2xl p-4 ${live ? "ring-1 ring-primary/35" : ""}`}>
    <div className="flex items-start gap-3">
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${live ? "bg-primary/15 text-foreground" : "bg-secondary text-muted-foreground"}`}>
        {recordingOnly ? <AudioLines className="size-4" /> : a.richtung === "eingehend" ? <PhoneIncoming className="size-4" /> : <PhoneOutgoing className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{nameFor(a)}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{({ gewaehlt: t("Started #2"), klingelt: t("Ringing"), angenommen: t("Answered"), verbunden: t("Connected to Lukas"), beendet: t("Ended"), besetzt: t("Busy"), keine_antwort: t("No answer"), fehlgeschlagen: t("Failed #2"), abgebrochen: t("Canceled"), verbindungsfehler: t("Connection failed"), unbekannt: t("Current status unconfirmed") } as Record<string, string>)[a.ergebnis] ?? a.ergebnis}{a.dauer != null ? ` · ${a.dauer}s` : ""}</p>
      </div>
      <time className="shrink-0 text-right text-[11px] text-muted-foreground" dateTime={a.createdAt}>{new Date(a.createdAt).toLocaleDateString(locale, { day: "2-digit", month: "2-digit" })}<br />{new Date(a.createdAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
    </div>
    {a.anlass && <p className="line-clamp-2 break-words text-xs text-muted-foreground">{a.anlass}</p>}
    {live && dataValue?.anbieter === "telnyx" && <LiveMonitor id={a.id} zustimmung={a.mithoerenZustimmung === true} aktiv={a.richtung === "ausgehend"} />}
    {a.detail && /^(Mailbox erkannt|Nach Verabschiedung)/.test(a.detail) && <p className="text-xs text-muted-foreground">{a.detail}</p>}
    <Recording anruf={a} />
  </article>;
  const more = (total: number) => total > visible && <Button variant="outline" className="h-11 w-full" onClick={() => setVisible(n => n + 8)}>{t("Show more ·")} {total - visible}</Button>;
  const leer = (text: string) => <p className="rounded-2xl bg-secondary/30 px-5 py-8 text-center text-sm text-muted-foreground">{text}</p>;

  return <Page breit icon={Phone} titel={t("Phone")} unterzeile={t("Contacts, conversations and recordings.")}
    aktionen={<><Button variant="ghost" size="sm" aria-label="SMS" className="phone-header-action h-10 gap-2" onClick={() => setDialog("sms")}><MessageSquare className="size-4" /><span>SMS</span></Button><Button variant="ghost" size="sm" aria-label={t("Setup")} className="phone-header-action h-10 gap-2" onClick={() => setDialog("einrichtung")}><Settings2 className="size-4" /><span>{t("Setup")}</span></Button></>}>
    <section className="phone-summary" aria-label={t("Phone overview")}>
      <div><strong>{!dataValue ? t("Phone overview") : continuous.length ? `${continuous.length} ${continuous.length === 1 ? t("active call") : t("active calls")}` : t("Your direct line")}</strong><p>{dataValue ? t("{v1} contacts · {v2} recordings ready from recent calls", { v1: contacts.length, v2: recordings.length }) : errorValue ? t("Current status unavailable") : t("Loading contacts and conversations …")}</p></div>
      <span className="phone-summary-icon"><Phone size={22} aria-hidden="true" /></span>
    </section>
    <Tabs value={area} onValueChange={change} className="space-y-4">
      <div ref={navigation} className="sticky top-0 z-10 space-y-3 bg-background/95 pb-3 pt-1 backdrop-blur-xl">
        <TabsList aria-label={t("Phone sections")} className="grid h-auto w-full grid-cols-4 rounded-2xl p-1">
          <TabsTrigger value="kontakte" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Contacts")} <span className="text-[10px] opacity-60">{contacts.length}</span></TabsTrigger>
          <TabsTrigger value="anrufe" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Calls #2")} {continuous.length > 0 && <span className="size-1.5 rounded-full bg-[var(--ok)]" />}</TabsTrigger>
          <TabsTrigger value="aufnahmen" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Recordings")} <span className="text-[10px] opacity-60">{recordings.length}</span></TabsTrigger>
          <TabsTrigger value="rueckrufe" className="min-h-11 rounded-xl px-1 text-xs sm:text-sm">{t("Callbacks")}</TabsTrigger>
        </TabsList>
        {continuous.length > 0 && area !== "anrufe" && <button onClick={() => change("anrufe")} className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-primary/10 px-3 text-left text-xs text-foreground"><span className="size-2 shrink-0 rounded-full bg-[var(--ok)]" /><span className="min-w-0 flex-1 truncate">{continuous.length === 1 ? t("{v1} · Call in progress", { v1: nameFor(continuous[0]) }) : t("{v1} calls in progress", { v1: continuous.length })}</span><span className="shrink-0">{t("Go to call →")}</span></button>}
        {area !== "rueckrufe" && <label className="flex h-11 items-center gap-2 rounded-xl bg-secondary/60 px-3 text-muted-foreground">
          <Search className="size-4 shrink-0" /><input aria-label={t("Search contacts or calls")} type="search" value={search} onChange={e => { setSearch(e.target.value); setVisible(8); }} placeholder={area === "kontakte" ? t("Search by name or number") : t("Search for a contact")} className="w-full min-w-0 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground" />
        </label>}
      </div>
      {errorValue && <p role="alert" className="text-sm text-[color:var(--bad)]">{errorValue}</p>}
      {!dataValue && !errorValue && <p className="py-8 text-center text-sm text-muted-foreground">{t("Loading phone …")}</p>}
      {dataValue && !dataValue.bereit.webhook && !dataValue.bereit.anrufen && <PhoneGuide />}
      {dataValue && (!dataValue.bereit.webhook || !dataValue.bereit.anrufen) && <button onClick={() => setDialog("einrichtung")} className="flex w-full items-center gap-2 rounded-xl bg-[var(--warn-soft)] p-3 text-left text-sm text-[color:var(--warn)]"><ShieldAlert className="size-4 shrink-0" /> {t("Phone setup is incomplete")} <ChevronRight className="ml-auto size-4 shrink-0" /></button>}
      <TabsContent value="kontakte" forceMount hidden={area !== "kontakte"} className="space-y-3">
        <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium">{t("Your contacts")}</h2><Button size="sm" className="h-11 gap-1.5" onClick={() => setDialog("kontakt")}><Plus className="size-4" /> {t("Add contact")}</Button></div>
        <div className="phone-contact-grid">{contactList.slice(0, visible).map(n => <NumberLine key={n.id} eintrag={n} onChange={loadValue} />)}</div>
        {dataValue && !contactList.length && leer(search ? t("No contacts match your search.") : t("No contacts yet. Add your first contact."))}
        {more(contactList.length)}
      </TabsContent>
      <TabsContent value="anrufe" forceMount hidden={area !== "anrufe"} className="space-y-4">
        {continuous.length > 0 && <section aria-label={t("Active calls")} className="space-y-3"><h2 className="text-sm font-medium">{t("On a call now")}</h2>{continuous.map(a => callCard(a, true))}</section>}
        <section aria-label={t("Recent calls")} className="space-y-3"><h2 className="text-sm font-medium">{t("Recent calls")}</h2>{past.slice(0, visible).map(a => callCard(a))}{dataValue && !past.length && leer(search ? t("No calls match your search.") : t("Completed calls will appear here."))}{more(past.length)}</section>
      </TabsContent>
      <TabsContent value="aufnahmen" forceMount hidden={area !== "aufnahmen"} className="space-y-3">
        <h2 className="text-sm font-medium">{t("Call recordings")}</h2>
        <div className="phone-contact-grid">{recordingList.slice(0, visible).map(a => callCard(a, false, true))}</div>
        {dataValue && !recordingList.length && leer(search ? t("No recordings match your search.") : t("No recordings ready from recent calls."))}
        {more(recordingList.length)}
      </TabsContent>
      <TabsContent value="rueckrufe" forceMount hidden={area !== "rueckrufe"}>
        <CallbackList kontakte={contacts} />
      </TabsContent>
    </Tabs>
    <Dialog open={dialog !== null} onOpenChange={open => { if (!open) setDialog(null); }}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-3xl p-5 sm:max-w-xl">
        <DialogHeader className="pr-6 text-left"><DialogTitle>{dialog === "kontakt" ? t("Add contact") : dialog === "sms" ? t("Messages") : t("Set up phone")}</DialogTitle><DialogDescription>{dialog === "kontakt" ? t("Name, phone number and permissions for this contact.") : dialog === "sms" ? t("Write text messages and view recent messages.") : t("Manage connection and phone number.")}</DialogDescription></DialogHeader>
        {dialog === "kontakt" && <div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                aria-label={t("Phone number")}
                value={newValue.nummer}
                onChange={(e) => setNew({ ...newValue, nummer: e.target.value })}
                placeholder="+49 151 12345678"
                className="h-11 min-w-0 w-full rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60 sm:w-auto sm:flex-1"
              />
              <input
                aria-label={t("Contact name")}
                value={newValue.name}
                onChange={(e) => setNew({ ...newValue, name: e.target.value })}
                placeholder="Name"
                className="h-11 rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60 sm:w-40"
              />
              <select
                aria-label={t("New contact’s access")}
                value={newValue.stufe}
                onChange={(e) => setNew({ ...newValue, stufe: e.target.value as Tier })}
                className="h-11 rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60"
              >
                <option value="privat">{t("Personal #2")}</option>
                <option value="oeffentlich">{t("Public")}</option>
                <option value="gesperrt">{t("Blocked")}</option>
              </select>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={newValue.darfAngerufenWerden} disabled={busy}
                onChange={e => setNew({ ...newValue, darfAngerufenWerden: e.target.checked })} />
              {t("Lukas may call this contact")}
            </label>
            <MonitorConsent value={newValue.mithoerenQuelle} disabled={busy}
              onChange={source => setNew({ ...newValue, mithoerenZustimmung: Boolean(source), mithoerenQuelle: source })} />
            <RecordingConsent value={newValue.aufnahmeQuelle} disabled={busy}
              onChange={source => setNew({ ...newValue, aufnahmeZustimmung: Boolean(source), aufnahmeQuelle: source })} />
            <Button className="mt-4" onClick={add} disabled={busy || !newValue.nummer.trim()}>
              {t("Add")}
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("Then ask in chat “Call")} {newValue.name.trim() || t("Contact name")} {t("please.”")}
            </p>
          {errorValue && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{errorValue}</p>}
        </div>}
        {dialog === "sms" && <SmsArea nummern={contacts} />}
        {dialog === "einrichtung" && <div className="space-y-4">
          {dataValue && (!dataValue.bereit.webhook || !dataValue.bereit.anrufen) && <PhoneGuide kompakt />}
          {dataValue?.anbieter === "telnyx" ? <TelnyxSetup /> : dataValue && <Setup onChange={loadValue} />}
          <details className="rounded-2xl bg-secondary/40 p-4 text-sm"><summary className="cursor-pointer">{t("Technical notes")}</summary><p className="mt-3 break-words text-xs text-muted-foreground">{t("For GPT Live, the OpenAI webhook must deliver")} <code>live.transport.incoming</code> {t("to #2")} <code>/api/telefon/eingehend</code> {t(". Having a signing key on file does not confirm that the event is enabled.")}</p>{dataValue && !dataValue.bereit.webhook && <p className="mt-2 text-[color:var(--warn)]">{t("The signing key for incoming calls is missing.")}</p>}</details>
        </div>}
      </DialogContent>
    </Dialog>
  </Page>;
}
