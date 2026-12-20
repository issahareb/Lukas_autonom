// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT, useSprache } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Phone, PhoneIncoming, PhoneOutgoing, Plus, Trash2, ShieldAlert, MessageSquare, Send, Search, Settings2, ChevronRight, AudioLines } from "lucide-react";
import { LiveMithoeren } from "@/components/telefon-mithoeren";
import { Seite } from "@/components/seite";
import { TelefonAnleitung } from "@/components/telefon-anleitung";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Stufe = "privat" | "oeffentlich" | "gesperrt";

type Nummer = {
  id: number;
  nummer: string;
  name: string;
  stufe: Stufe;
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

type Anruf = {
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

type Antwort = {
  nummern: Nummer[];
  anrufe: Anruf[];
  bereit: { webhook: boolean; anrufen: boolean };
  anbieter?: "twilio" | "telnyx";
};

const STUFE: Record<Stufe, { label: string; cls: string; hilfe: string }> = {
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
function zeigeNummer(ziffern: string): string {
  if (ziffern.length < 7) return "+" + ziffern;
  return `+${ziffern.slice(0, 2)} ${ziffern.slice(2, 5)} ${ziffern.slice(5)}`;
}

function AufnahmeZustimmung({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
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

function MithoerenZustimmung({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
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

function Aufnahme({ anruf }: { anruf: Anruf }) {
  const t = useT();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState("");
  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  const laden = async () => {
    setBusy(true); setFehler("");
    try {
      const res = await fetch(`${BASE}/api/lukas/telefon/anrufe/${anruf.id}/aufnahme`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t("Could not load recording."));
      setBlob(await res.blob());
    } catch (err) { setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error")); }
    finally { setBusy(false); }
  };
  if (!anruf.aufnahmeStatus || anruf.aufnahmeStatus === "aus") return null;
  if (anruf.aufnahmeStatus !== "completed") return <p className="text-xs text-muted-foreground">
    {{ angefordert: t("Recording requested, awaiting confirmation"), "in-progress": t("Recording in progress"), absent: t("No recording available") }[anruf.aufnahmeStatus] ?? t("Recording status unknown")}
  </p>;
  return <div className="w-full space-y-2">
    {url ? <>
      <audio controls src={url} className="h-10 w-full" aria-label={t("Call recording")} />
      <a href={url} download={`anruf-${anruf.id}.${blob?.type.includes("wav") ? "wav" : "mp3"}`} className="text-xs text-foreground underline">{t("Download recording")}</a>
    </> : <Button variant="secondary" size="sm" disabled={busy} onClick={laden}>{busy ? t("Loading recording …") : t("Listen to recording")}{anruf.aufnahmeDauer != null ? ` · ${anruf.aufnahmeDauer}s` : ""}</Button>}
    {fehler && <p role="alert" className="text-xs text-[color:var(--bad)]">{fehler}</p>}
  </div>;
}

function NummerZeile({ eintrag, onChange }: { eintrag: Nummer; onChange: () => void }) {
  const { t, locale } = useSprache();
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const patch = async (werte: Partial<Nummer>) => {
    setBusy(true);
    setFehler(null);
    try {
      await api(`/${eintrag.id}`, { method: "PATCH", body: JSON.stringify(werte) });
      onChange();
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  /*
   * Goes the same way as Lukas' call — including checking if the number is shared — a button that
   * bypasses the lock that manages the same page would not be a lock.
   */
  const testanruf = async () => {
    setBusy(true);
    setFehler(null);
    setMeldung(null);
    try {
      const r = await api("/testanruf", {
        method: "POST",
        body: JSON.stringify({ nummer: eintrag.nummer }),
      });
      setMeldung(r.meldung ?? t("Call initiated."));
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const loeschen = async () => {
    if (!confirm(t("Remove {v1} from the list?", { v1: eintrag.name || zeigeNummer(eintrag.nummer) }))) return;
    setBusy(true);
    try {
      await api(`/${eintrag.id}`, { method: "DELETE" });
      onChange();
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
      setBusy(false);
    }
  };

  return <article className="card-soft rounded-2xl p-4">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-medium text-foreground">{(eintrag.name || "?").slice(0, 1).toLocaleUpperCase("de")}</span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{eintrag.name || t("Unnamed")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{zeigeNummer(eintrag.nummer)}</p>
      </div>
      {eintrag.darfAngerufenWerden && eintrag.stufe !== "gesperrt" && <Button size="sm" variant="secondary" disabled={busy} onClick={testanruf} className="h-11 shrink-0 gap-2" aria-label={t("Test call to {v1}", { v1: eintrag.name || zeigeNummer(eintrag.nummer) })}><PhoneOutgoing className="size-4" /><span className="hidden sm:inline">{t("Test call")}</span></Button>}
    </div>
    <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
      <span className={`rounded-full px-2 py-1 ${STUFE[eintrag.stufe].cls}`}>{({ privat: t("Personal #2"), oeffentlich: t("Public"), gesperrt: t("Blocked") })[eintrag.stufe]}</span>
      {eintrag.aufnahmeZustimmung && <span className="rounded-full bg-secondary/60 px-2 py-1">{t("Recording allowed")}</span>}
      {eintrag.mithoerenZustimmung && <span className="rounded-full bg-secondary/60 px-2 py-1">{t("Live listening allowed")}</span>}
    </div>
    <details className="group mt-1">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">{t("Edit contact")} <ChevronRight className="size-4 transition-transform group-open:rotate-90" /></summary>
      {eintrag.notiz && <p className="break-words text-sm text-muted-foreground">{eintrag.notiz}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(Object.keys(STUFE) as Stufe[]).map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            onClick={() => patch({ stufe: s })}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              eintrag.stufe === s ? STUFE[s].cls : "bg-secondary/50 text-muted-foreground hover:bg-secondary"
            }`}
          >
            {t(STUFE[s].label)}
          </button>
        ))}

        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={eintrag.darfAngerufenWerden}
            disabled={busy}
            onChange={(e) => patch({ darfAngerufenWerden: e.target.checked })}
          />
          {t("Lukas may call this number")}
        </label>
      </div>

      <p className="mt-2 text-xs text-muted-foreground">{t(STUFE[eintrag.stufe].hilfe)}</p>
      <MithoerenZustimmung value={eintrag.mithoerenZustimmung ? eintrag.mithoerenQuelle || "schriftlich" : ""} disabled={busy}
        onChange={quelle => patch({ mithoerenZustimmung: Boolean(quelle), mithoerenQuelle: quelle })} />
      <AufnahmeZustimmung value={eintrag.aufnahmeZustimmung ? eintrag.aufnahmeQuelle || "bestaetigt" : ""} disabled={busy}
        onChange={quelle => patch({ aufnahmeZustimmung: Boolean(quelle), aufnahmeQuelle: quelle })} />
      {eintrag.aufnahmeZustimmung && eintrag.aufnahmeBestaetigtAm && <p className="mt-1 text-xs text-muted-foreground">
        {t("Recorded on")} {new Date(eintrag.aufnahmeBestaetigtAm).toLocaleDateString(locale)}
      </p>}


      <Button variant="ghost" size="sm" onClick={loeschen} disabled={busy} className="mt-3 gap-2 text-[color:var(--bad)]"><Trash2 className="size-4" /> {t("Remove contact")}</Button>
    </details>
    {meldung && <p role="status" className="mt-2 text-xs text-[color:var(--ok)]">{meldung}</p>}
    {fehler && <p role="alert" className="mt-2 text-xs text-[color:var(--bad)]">{fehler}</p>}
  </article>;
}

/*
 * The server does the three steps — Trunk, Origination, Number — and it has the access data as an
 * environment variable anyway, so they don't have to go to a terminal or a chat.
 */
function Einrichtung({ onChange }: { onChange: () => void }) {
  const t = useT();
  const [stand, setStand] = useState<TwilioStand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [schritte, setSchritte] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const laden = useCallback(async () => {
    try {
      setStand(await api("/twilio"));
      setFehler(null);
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Twilio unavailable"));
    }
  }, []);

  useEffect(() => {
    void laden();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void laden(); }, 4000);
    return () => clearInterval(timer);
  }, [laden]);

  const einrichten = async (nummer: string) => {
    setBusy(true);
    setFehler(null);
    setSchritte([]);
    try {
      const r = await api("/einrichten", { method: "POST", body: JSON.stringify({ nummer }) });
      setSchritte(r.schritte ?? []);
      await laden();
      onChange();
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  if (fehler && !stand) {
    return (
      <div className="card-soft rounded-3xl p-5 text-sm">
        <p className="font-medium">Twilio</p>
        <p className="mt-1 text-muted-foreground">{fehler}</p>
      </div>
    );
  }
  if (!stand) return null;

  const fertig = stand.ziel !== null && stand.origination.includes(stand.ziel) && stand.amTrunk.length > 0;

  return (
    <div className="card-soft rounded-3xl p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <PhoneIncoming className="size-4" /> {t("Incoming calls")}
      </h2>

      {fertig ? (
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
          const dran = stand.amTrunk.includes(n.nummer);
          return (
            <div key={n.nummer} className="flex items-center gap-3 rounded-2xl bg-muted/60 px-3.5 py-2.5">
              <span className="font-mono text-sm">{n.nummer}</span>
              {dran && <span className="rounded bg-[var(--ok-soft)] px-2 py-0.5 text-[0.65rem] text-[color:var(--ok)]">{t("ON TRUNK")}</span>}
              <Button
                size="sm"
                variant={dran ? "ghost" : "default"}
                className="ml-auto"
                disabled={busy}
                onClick={() => einrichten(n.nummer)}
              >
                {dran ? t("Check again") : t("Set up")}
              </Button>
            </div>
          );
        })}
      </div>

      {schritte.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          {schritte.map((s) => (
            <li key={s}>· {s}</li>
          ))}
        </ul>
      )}
      {fehler && <p className="mt-3 text-sm text-[color:var(--bad)]">{fehler}</p>}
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

function TelnyxEinrichtung() {
  const t = useT();
  const [stand, setStand] = useState<TelnyxStatus | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const laden = useCallback(async () => {
    setBusy(true);
    try { setStand(await api("/telnyx")); setFehler(null); }
    catch (err) { setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Telnyx unavailable")); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void laden(); }, [laden]);
  return <div className="card-soft rounded-3xl p-5 space-y-3">
    <div className="flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-medium"><Phone className="size-4" /> {t("Telnyx · Incoming and outgoing calls")}</h2>
      <Button size="sm" variant="outline" disabled={busy} onClick={laden}>{busy ? t("Checking… #2") : t("Check status")}</Button>
    </div>
    {stand && <>
      <p className="font-mono text-sm">{stand.nummer}</p>
      <p className={stand.bereit ? "text-sm text-[color:var(--ok)]" : "text-sm text-[color:var(--warn)]"}>{stand.hinweis}</p>
      <p className="text-sm text-muted-foreground">{t("Configuration")} {stand.konfiguriert ? t("configured") : t("incomplete")} {t("· Number")} {stand.freigeschaltet ? t("active") : t("Activation pending")}</p>
      {!stand.freigeschaltet && <a className="inline-block text-sm underline" href="https://portal.telnyx.com/" target="_blank" rel="noreferrer">{t("Activate number in Telnyx")}</a>}
    </>}
    {fehler && <p role="alert" className="text-sm text-[color:var(--bad)]">{fehler}</p>}
  </div>;
}


type SmsZeile = {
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
function SmsBereich({ nummern }: { nummern: Nummer[] }) {
  const { t, locale } = useSprache();
  const [an, setAn] = useState("");
  const [text, setText] = useState("");
  const [zeilen, setZeilen] = useState<SmsZeile[]>([]);
  const [bereit, setBereit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      const antwort = await fetch(`${BASE}/api/lukas/sms`, { headers: authHeaders() });
      if (!antwort.ok) return;
      const daten = await antwort.json();
      setZeilen(daten.nachrichten ?? []);
      setBereit(Boolean(daten.bereit));
    } catch {
      /* Die Liste ist Beiwerk; ein Fehler hier darf das Feld nicht blockieren. */
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  /*
   * The segment number is on the field, not in a footnote. 160 characters is an SMS — but a single
   * emoji or typographical indent switches to Unicode, and then it's 70.
   */
  const GSM7 =
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà" +
    "^{}\\[~]|€";
  const unicode = [...text].some((z) => !GSM7.includes(z));
  const proTeil = unicode ? (text.length > 70 ? 67 : 70) : text.length > 160 ? 153 : 160;
  const teile = text.length === 0 ? 0 : Math.ceil(text.length / proTeil);

  const senden = async () => {
    if (!an.trim() || !text.trim()) return;
    setBusy(true);
    setFehler(null);
    setMeldung(null);
    try {
      const antwort = await fetch(`${BASE}/api/lukas/sms`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ an, text }),
      });
      const daten = await antwort.json();
      if (!antwort.ok) throw new Error(daten?.error ?? daten?.fehler ?? t("SMS could not be sent"));
      setMeldung(t("Sent to {v1}{v2}", { v1: daten.nummer, v2: daten.preis ? ` · ${daten.preis}` : "" }));
      setText("");
      await laden();
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("SMS could not be sent"));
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

      {!bereit && (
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
          {nummern.map((n) => (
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
            {teile > 0 && (
              <>
                {" · "}
                <span className={teile > 1 ? "text-[color:var(--warn)]" : ""}>
                  {teile} SMS
                </span>
                {unicode && <span className="text-[color:var(--warn)]"> {t("· Unicode, only 70 characters per segment")}</span>}
              </>
            )}
          </span>
          <Button
            size="sm"
            className="ml-auto gap-2"
            disabled={busy || !an.trim() || !text.trim()}
            onClick={senden}
          >
            <Send className="size-4" />
            {t("Send")}
          </Button>
        </div>

        {fehler && <p className="text-sm text-[color:var(--bad)]">{fehler}</p>}
        {meldung && <p className="text-sm text-[color:var(--ok)]">{meldung}</p>}
      </div>

      {zeilen.length > 0 && (
        <div className="mt-4 space-y-1 border-t border-border pt-3">
          {zeilen.slice(0, 8).map((z) => (
            <div key={z.id} className="flex items-start gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-secondary/40">
              <span className="font-mono shrink-0">{zeigeNummer(z.nummer)}</span>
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

type Rueckruf = { id: string; kontakt_id: number | null; faellig_am: string; status: string; ergebnis: string; anruf_status?: string };
function RueckrufListe({ kontakte }: { kontakte: Nummer[] }) {
  const { t, locale } = useSprache();
  const [rows, setRows] = useState<Rueckruf[]>([]);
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
      <p>{kontakte.find(k => k.id === r.kontakt_id)?.name || t("Contact")} · {new Date(r.faellig_am).toLocaleString(locale)} · {r.status}</p>
      {r.ergebnis && <p className="break-words text-muted-foreground">{r.ergebnis}</p>}
      {r.anruf_status && <p>{t("Call status")} {r.anruf_status}</p>}
      {r.status === "geplant" && <Button variant="outline" disabled={busy !== null} onClick={() => void cancel(r.id)}>{t("Cancel callback")}</Button>}
    </div>)}
  </section>;
}

export default function Telefon() {
  const { t, locale } = useSprache();
  const [daten, setDaten] = useState<Antwort | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const leererKontakt = { nummer: "", name: "", stufe: "oeffentlich" as Stufe, darfAngerufenWerden: false, aufnahmeZustimmung: false, aufnahmeQuelle: "", mithoerenZustimmung: false, mithoerenQuelle: "" };
  const [neu, setNeu] = useState(leererKontakt);
  const [busy, setBusy] = useState(false);
  const [bereich, setBereich] = useState("kontakte");
  const [suche, setSuche] = useState("");
  const [sichtbar, setSichtbar] = useState(8);
  const [dialog, setDialog] = useState<"kontakt" | "sms" | "einrichtung" | null>(null);
  const navigation = useRef<HTMLDivElement>(null);

  const laden = useCallback(async () => {
    try {
      const antwort = await api("");
      /*
       * `daten.bereit.webhook` and `daten .anrufe.length` reach two levels deep. If one of them is
       * missing — unexpected response, half response, proxy in between — the access and React spawns
       * the whole page: black screen instead of an incomplete list. And that's what happened when
       * you looked through it.
       */
      if (!antwort || typeof antwort !== "object" || !antwort.bereit) {
        throw new Error(t("Unexpected response from the server"));
      }
      setDaten({ ...antwort, nummern: Array.isArray(antwort.nummern) ? antwort.nummern : [], anrufe: Array.isArray(antwort.anrufe) ? antwort.anrufe : [] });
      setFehler(null);
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Could not load"));
    }
  }, []);

  useEffect(() => {
    void laden();
    const timer = window.setInterval(() => { if (!document.hidden) void laden(); }, 4000);
    return () => window.clearInterval(timer);
  }, [laden]);

  const hinzufuegen = async () => {
    if (!neu.nummer.trim()) return;
    setBusy(true);
    setFehler(null);
    try {
      await api("", { method: "POST", body: JSON.stringify(neu) });
      setNeu(leererKontakt);
      setDialog(null);
      setSuche("");
      setBereich("kontakte");
      await laden();
    } catch (err) {
      setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const wechsel = (value: string) => {
    setBereich(value); setSuche(""); setSichtbar(8);
    navigation.current?.closest(".app-scroll")?.scrollTo?.({ top: 0 });
  };
  const kontakte = daten?.nummern ?? [];
  const nameFuer = (a: Anruf) => kontakte.find(n => n.nummer === a.nummer)?.name || zeigeNummer(a.nummer);
  const passt = (name: string, nummer: string) => !suche.trim() || name.toLocaleLowerCase("de").includes(suche.trim().toLocaleLowerCase("de")) || nummer.includes(suche.replace(/[^0-9]/g, "")) && /[0-9]/.test(suche);
  const kontaktListe = kontakte.filter(n => passt(n.name, n.nummer));
  const aktiv = (a: Anruf) => ["gewaehlt", "klingelt", "angenommen", "verbunden"].includes(a.ergebnis);
  const laufend = (daten?.anrufe ?? []).filter(aktiv);
  const vergangen = (daten?.anrufe ?? []).filter(a => !aktiv(a) && passt(nameFuer(a), a.nummer));
  const aufnahmen = (daten?.anrufe ?? []).filter(a => a.aufnahmeStatus === "completed");
  const aufnahmeListe = aufnahmen.filter(a => passt(nameFuer(a), a.nummer));
  const anrufKarte = (a: Anruf, live = false, recordingOnly = false) => <article key={a.id} className={`card-soft space-y-3 rounded-2xl p-4 ${live ? "ring-1 ring-primary/35" : ""}`}>
    <div className="flex items-start gap-3">
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${live ? "bg-primary/15 text-foreground" : "bg-secondary text-muted-foreground"}`}>
        {recordingOnly ? <AudioLines className="size-4" /> : a.richtung === "eingehend" ? <PhoneIncoming className="size-4" /> : <PhoneOutgoing className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{nameFuer(a)}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{({ gewaehlt: t("Started #2"), klingelt: t("Ringing"), angenommen: t("Answered"), verbunden: t("Connected to Lukas"), beendet: t("Ended"), besetzt: t("Busy"), keine_antwort: t("No answer"), fehlgeschlagen: t("Failed #2"), abgebrochen: t("Canceled"), verbindungsfehler: t("Connection failed"), unbekannt: t("Current status unconfirmed") } as Record<string, string>)[a.ergebnis] ?? a.ergebnis}{a.dauer != null ? ` · ${a.dauer}s` : ""}</p>
      </div>
      <time className="shrink-0 text-right text-[11px] text-muted-foreground" dateTime={a.createdAt}>{new Date(a.createdAt).toLocaleDateString(locale, { day: "2-digit", month: "2-digit" })}<br />{new Date(a.createdAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
    </div>
    {a.anlass && <p className="line-clamp-2 break-words text-xs text-muted-foreground">{a.anlass}</p>}
    {live && daten?.anbieter === "telnyx" && <LiveMithoeren id={a.id} zustimmung={a.mithoerenZustimmung === true} aktiv={a.richtung === "ausgehend"} />}
    {a.detail && /^(Mailbox erkannt|Nach Verabschiedung)/.test(a.detail) && <p className="text-xs text-muted-foreground">{a.detail}</p>}
    <Aufnahme anruf={a} />
  </article>;
  const mehr = (gesamt: number) => gesamt > sichtbar && <Button variant="outline" className="h-11 w-full" onClick={() => setSichtbar(n => n + 8)}>{t("Show more ·")} {gesamt - sichtbar}</Button>;
  const leer = (text: string) => <p className="rounded-2xl bg-secondary/30 px-5 py-8 text-center text-sm text-muted-foreground">{text}</p>;

  return <Seite breit icon={Phone} titel={t("Phone")} unterzeile={t("Contacts, conversations and recordings.")}
    aktionen={<><Button variant="ghost" size="sm" aria-label="SMS" className="phone-header-action h-10 gap-2" onClick={() => setDialog("sms")}><MessageSquare className="size-4" /><span>SMS</span></Button><Button variant="ghost" size="sm" aria-label={t("Setup")} className="phone-header-action h-10 gap-2" onClick={() => setDialog("einrichtung")}><Settings2 className="size-4" /><span>{t("Setup")}</span></Button></>}>
    <section className="phone-summary" aria-label={t("Phone overview")}>
      <div><strong>{!daten ? t("Phone overview") : laufend.length ? `${laufend.length} ${laufend.length === 1 ? t("active call") : t("active calls")}` : t("Your direct line")}</strong><p>{daten ? t("{v1} contacts · {v2} recordings ready from recent calls", { v1: kontakte.length, v2: aufnahmen.length }) : fehler ? t("Current status unavailable") : t("Loading contacts and conversations …")}</p></div>
      <span className="phone-summary-icon"><Phone size={22} aria-hidden="true" /></span>
    </section>
    <Tabs value={bereich} onValueChange={wechsel} className="space-y-4">
      <div ref={navigation} className="sticky top-0 z-10 space-y-3 bg-background/95 pb-3 pt-1 backdrop-blur-xl">
        <TabsList aria-label={t("Phone sections")} className="grid h-auto w-full grid-cols-4 rounded-2xl p-1">
          <TabsTrigger value="kontakte" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Contacts")} <span className="text-[10px] opacity-60">{kontakte.length}</span></TabsTrigger>
          <TabsTrigger value="anrufe" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Calls #2")} {laufend.length > 0 && <span className="size-1.5 rounded-full bg-[var(--ok)]" />}</TabsTrigger>
          <TabsTrigger value="aufnahmen" className="min-h-11 gap-1.5 rounded-xl px-1 text-xs sm:text-sm">{t("Recordings")} <span className="text-[10px] opacity-60">{aufnahmen.length}</span></TabsTrigger>
          <TabsTrigger value="rueckrufe" className="min-h-11 rounded-xl px-1 text-xs sm:text-sm">{t("Callbacks")}</TabsTrigger>
        </TabsList>
        {laufend.length > 0 && bereich !== "anrufe" && <button onClick={() => wechsel("anrufe")} className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-primary/10 px-3 text-left text-xs text-foreground"><span className="size-2 shrink-0 rounded-full bg-[var(--ok)]" /><span className="min-w-0 flex-1 truncate">{laufend.length === 1 ? t("{v1} · Call in progress", { v1: nameFuer(laufend[0]) }) : t("{v1} calls in progress", { v1: laufend.length })}</span><span className="shrink-0">{t("Go to call →")}</span></button>}
        {bereich !== "rueckrufe" && <label className="flex h-11 items-center gap-2 rounded-xl bg-secondary/60 px-3 text-muted-foreground">
          <Search className="size-4 shrink-0" /><input aria-label={t("Search contacts or calls")} type="search" value={suche} onChange={e => { setSuche(e.target.value); setSichtbar(8); }} placeholder={bereich === "kontakte" ? t("Search by name or number") : t("Search for a contact")} className="w-full min-w-0 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground" />
        </label>}
      </div>
      {fehler && <p role="alert" className="text-sm text-[color:var(--bad)]">{fehler}</p>}
      {!daten && !fehler && <p className="py-8 text-center text-sm text-muted-foreground">{t("Loading phone …")}</p>}
      {daten && !daten.bereit.webhook && !daten.bereit.anrufen && <TelefonAnleitung />}
      {daten && (!daten.bereit.webhook || !daten.bereit.anrufen) && <button onClick={() => setDialog("einrichtung")} className="flex w-full items-center gap-2 rounded-xl bg-[var(--warn-soft)] p-3 text-left text-sm text-[color:var(--warn)]"><ShieldAlert className="size-4 shrink-0" /> {t("Phone setup is incomplete")} <ChevronRight className="ml-auto size-4 shrink-0" /></button>}
      <TabsContent value="kontakte" forceMount hidden={bereich !== "kontakte"} className="space-y-3">
        <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium">{t("Your contacts")}</h2><Button size="sm" className="h-11 gap-1.5" onClick={() => setDialog("kontakt")}><Plus className="size-4" /> {t("Add contact")}</Button></div>
        <div className="phone-contact-grid">{kontaktListe.slice(0, sichtbar).map(n => <NummerZeile key={n.id} eintrag={n} onChange={laden} />)}</div>
        {daten && !kontaktListe.length && leer(suche ? t("No contacts match your search.") : t("No contacts yet. Add your first contact."))}
        {mehr(kontaktListe.length)}
      </TabsContent>
      <TabsContent value="anrufe" forceMount hidden={bereich !== "anrufe"} className="space-y-4">
        {laufend.length > 0 && <section aria-label={t("Active calls")} className="space-y-3"><h2 className="text-sm font-medium">{t("On a call now")}</h2>{laufend.map(a => anrufKarte(a, true))}</section>}
        <section aria-label={t("Recent calls")} className="space-y-3"><h2 className="text-sm font-medium">{t("Recent calls")}</h2>{vergangen.slice(0, sichtbar).map(a => anrufKarte(a))}{daten && !vergangen.length && leer(suche ? t("No calls match your search.") : t("Completed calls will appear here."))}{mehr(vergangen.length)}</section>
      </TabsContent>
      <TabsContent value="aufnahmen" forceMount hidden={bereich !== "aufnahmen"} className="space-y-3">
        <h2 className="text-sm font-medium">{t("Call recordings")}</h2>
        <div className="phone-contact-grid">{aufnahmeListe.slice(0, sichtbar).map(a => anrufKarte(a, false, true))}</div>
        {daten && !aufnahmeListe.length && leer(suche ? t("No recordings match your search.") : t("No recordings ready from recent calls."))}
        {mehr(aufnahmeListe.length)}
      </TabsContent>
      <TabsContent value="rueckrufe" forceMount hidden={bereich !== "rueckrufe"}>
        <RueckrufListe kontakte={kontakte} />
      </TabsContent>
    </Tabs>
    <Dialog open={dialog !== null} onOpenChange={open => { if (!open) setDialog(null); }}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-3xl p-5 sm:max-w-xl">
        <DialogHeader className="pr-6 text-left"><DialogTitle>{dialog === "kontakt" ? t("Add contact") : dialog === "sms" ? t("Messages") : t("Set up phone")}</DialogTitle><DialogDescription>{dialog === "kontakt" ? t("Name, phone number and permissions for this contact.") : dialog === "sms" ? t("Write text messages and view recent messages.") : t("Manage connection and phone number.")}</DialogDescription></DialogHeader>
        {dialog === "kontakt" && <div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                aria-label={t("Phone number")}
                value={neu.nummer}
                onChange={(e) => setNeu({ ...neu, nummer: e.target.value })}
                placeholder="+49 151 12345678"
                className="h-11 min-w-0 w-full rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60 sm:w-auto sm:flex-1"
              />
              <input
                aria-label={t("Contact name")}
                value={neu.name}
                onChange={(e) => setNeu({ ...neu, name: e.target.value })}
                placeholder="Name"
                className="h-11 rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60 sm:w-40"
              />
              <select
                aria-label={t("New contact’s access")}
                value={neu.stufe}
                onChange={(e) => setNeu({ ...neu, stufe: e.target.value as Stufe })}
                className="h-11 rounded-full bg-muted/60 px-4 text-base outline-none transition-colors focus:bg-muted/60"
              >
                <option value="privat">{t("Personal #2")}</option>
                <option value="oeffentlich">{t("Public")}</option>
                <option value="gesperrt">{t("Blocked")}</option>
              </select>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={neu.darfAngerufenWerden} disabled={busy}
                onChange={e => setNeu({ ...neu, darfAngerufenWerden: e.target.checked })} />
              {t("Lukas may call this contact")}
            </label>
            <MithoerenZustimmung value={neu.mithoerenQuelle} disabled={busy}
              onChange={quelle => setNeu({ ...neu, mithoerenZustimmung: Boolean(quelle), mithoerenQuelle: quelle })} />
            <AufnahmeZustimmung value={neu.aufnahmeQuelle} disabled={busy}
              onChange={quelle => setNeu({ ...neu, aufnahmeZustimmung: Boolean(quelle), aufnahmeQuelle: quelle })} />
            <Button className="mt-4" onClick={hinzufuegen} disabled={busy || !neu.nummer.trim()}>
              {t("Add")}
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("Then ask in chat “Call")} {neu.name.trim() || t("Contact name")} {t("please.”")}
            </p>
          {fehler && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{fehler}</p>}
        </div>}
        {dialog === "sms" && <SmsBereich nummern={kontakte} />}
        {dialog === "einrichtung" && <div className="space-y-4">
          {daten && (!daten.bereit.webhook || !daten.bereit.anrufen) && <TelefonAnleitung kompakt />}
          {daten?.anbieter === "telnyx" ? <TelnyxEinrichtung /> : daten && <Einrichtung onChange={laden} />}
          <details className="rounded-2xl bg-secondary/40 p-4 text-sm"><summary className="cursor-pointer">{t("Technical notes")}</summary><p className="mt-3 break-words text-xs text-muted-foreground">{t("For GPT Live, the OpenAI webhook must deliver")} <code>live.transport.incoming</code> {t("to #2")} <code>/api/telefon/eingehend</code> {t(". Having a signing key on file does not confirm that the event is enabled.")}</p>{daten && !daten.bereit.webhook && <p className="mt-2 text-[color:var(--warn)]">{t("The signing key for incoming calls is missing.")}</p>}</details>
        </div>}
      </DialogContent>
    </Dialog>
  </Seite>;
}
