// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache } from "@/lib/i18n";
import VerbrauchFallstudie from "./verbrauch-fallstudie";
import { useCallback, useEffect, useState } from "react";

type Tokens = { aufrufe: number; eingabe: number; ausgabe: number; cacheLesen: number; cacheSchreiben: number; gesamt: number };
type Tag = Tokens & { tag: string; erfasst: boolean; liveSekunden: number; liveSitzungen: number; liveOhneMesswert: number; liveOffen: number };
type Bericht = {
  stand: string; tageswerte: Tag[];
  modelle: (Tokens & { provider: string; model: string; quelle: string })[];
  liveModelle: { model: string; quelle: string; sekunden: number; sitzungen: number; ohneMesswert: number; offen: number }[];
  cacheHinweis?: string;
  auftraege?: { id: string; conversationId: number | null; quelle: string; status: string; gestartetAt: string; gesamt: number; ohneMesswert: number;
    aufrufe: {id: string; quelle: string; model: string; phase: string; status: string; eingabe: number | null; ausgabe: number | null; cacheLesen: number | null; cacheSchreiben: number | null; kontext: {systemZeichen: number; verlaufZeichen: number; ergebnisZeichen: number; schemaZeichen: number; werkzeuge: number}}[] }[];
  guthaben: { usd: number; organisation: string; bestaetigtAt: string } | null;
};
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("lukas_token") ?? ""}` });
const statusText: Record<string, string> = {laeuft:"Noch kein Abschluss erfasst", antwort:"Antwort erstellt", blockiert:"Zugangsblockade", fehler:"Fehler", abgebrochen:"Abgebrochen"};
const quellen: Record<string, string> = { unteragent: "Unteragent", chat: "Chat", autonomie: "Autonome Arbeit", reflexion: "Reflexion", moltbook: "Moltbook", studio: "Studio", ausgabe: "Antwortpolitur", telefon: "Telefonie", sprache: "Sprachchat", portfolio: "Portfolio", sonstige: "Sonstige", unzugeordnet: "Ältere Daten ohne Zuordnung" };
export default function Verbrauch() {
  const { t, locale } = useSprache();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const zahl = (n: number) => number.format(n);
  const tokens = (n: number) => n === 1 ? t("1 token") : t("{count} tokens", { count: zahl(n) });
  const source = (key: string) => Object.prototype.hasOwnProperty.call(quellen, key) ? t(quellen[key]) : key;
  const status = (key: string) => Object.prototype.hasOwnProperty.call(statusText, key) ? t(statusText[key]) : key;
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const stamp = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? dates.format(date) + " UTC" : t("unknown");
  };
  const [daten, setDaten] = useState<Bericht | null>(null);
  const [fehler, setFehler] = useState("");
  const [betrag, setBetrag] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [speichert, setSpeichert] = useState(false);
  const [meldung, setMeldung] = useState("");
  const laden = useCallback(async () => {
    try {
      const r = await fetch(`${BASE}/api/lukas/verbrauch`, { headers: headers() });
      if (!r.ok) throw new Error();
      const body = await r.json();
      if (!Array.isArray(body.tageswerte) || !Array.isArray(body.modelle) || !Array.isArray(body.liveModelle)) throw new Error();
      setDaten(body); setFehler("");
    } catch { setFehler(t("Could not refresh usage. Any figures shown are from the last successful update.")); }
  }, []);
  useEffect(() => { void laden(); const timer = setInterval(laden, 60000); return () => clearInterval(timer); }, [laden]);
  const speichern = async (e: React.FormEvent) => {
    e.preventDefault(); setMeldung("");
    const usd = Number(betrag.replace(",", "."));
    if (!betrag.trim() || !Number.isFinite(usd) || !organisation.trim()) { setMeldung(t("Enter the amount and organization.")); return; }
    setSpeichert(true);
    try {
      const r = await fetch(`${BASE}/api/lukas/openai-guthaben`, { method: "PUT", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify({ usd, organisation }) });
      if (!r.ok) throw new Error();
      setBetrag(""); setMeldung(t("Balance saved.")); await laden();
    } catch { setMeldung(t("Could not save the balance. The previous balance is still on file.")); }
    finally { setSpeichert(false); }
  };
  const reported = daten?.tageswerte.filter(day => day.erfasst) ?? [];
  const gesamt = reported.reduce((sum, day) => sum + day.gesamt, 0);
  return <section className="space-y-4" aria-label={t("Usage and OpenAI balance")}>
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{t("Usage details")}</h2><button onClick={laden} className="rounded-full border px-4 py-2 text-sm">{t("Refresh")}</button></div>
    <VerbrauchFallstudie />
    {fehler && <p role="alert" className="text-sm text-[color:var(--warn)]">{t(fehler)}</p>}
    {!daten && !fehler && <p role="status">{t("Loading usage …")}</p>}
    {daten && <>
      <div className="card-soft rounded-3xl p-5 space-y-2">
        <p className="text-sm text-muted-foreground">{daten.tageswerte.length === 1 ? t("Recorded model tokens · 1 UTC day") : t("Recorded model tokens · {days} UTC days", {days:zahl(daten.tageswerte.length)})}</p>
        <p className="text-3xl font-semibold tabular-nums">{reported.length ? zahl(gesamt) : t("No measurements for this period.")}</p>
        <p className="text-xs text-muted-foreground">{t("Each total counts input, cache reads, cache writes and output once. Provider invoices may differ.")} {t("Updated")} {stamp(daten.stand)}</p>
      </div>
      <div className="card-soft rounded-3xl p-5 space-y-3"><h3 className="font-medium">{t("OpenAI balance")}</h3>
        <p className="text-2xl font-semibold">{daten.guthaben ? new Intl.NumberFormat(locale, {style:"currency",currency:"USD"}).format(daten.guthaben.usd) : t("No confirmed balance yet")}</p>
        {daten.guthaben && <p className="text-xs text-muted-foreground">{daten.guthaben.organisation} · {t("Manually confirmed on")} {stamp(daten.guthaben.bestaetigtAt)}</p>}
        <p className="text-sm text-muted-foreground">{t("This saved balance excludes usage, top-ups and expired credits since the date shown. It does not update automatically.")}</p>
        <a href="https://platform.openai.com/settings/organization/billing/overview" target="_blank" rel="noreferrer" className="inline-block text-sm underline">{t("View current balance on OpenAI")}</a>
        <details><summary className="cursor-pointer text-sm">{t("Record balance")}</summary><form onSubmit={speichern} className="mt-3 flex flex-col gap-3">
          <label className="text-sm">{t("OpenAI organization")}<input aria-label={t("OpenAI organization")} value={organisation} onChange={e=>setOrganisation(e.target.value)} maxLength={120} required className="mt-1 block w-full rounded-xl border bg-background p-3" /></label>
          <label className="text-sm">{t("Balance in USD")}<input aria-label={t("Balance in USD")} inputMode="decimal" value={betrag} onChange={e=>setBetrag(e.target.value)} required className="mt-1 block w-full rounded-xl border bg-background p-3" /></label>
          <button disabled={speichert} className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">{speichert ? t("Saving …") : t("Save current balance")}</button>
        </form></details>{meldung && <p role="status" className="text-sm">{t(meldung)}</p>}
      </div>
      <details className="card-soft rounded-3xl p-5"><summary className="cursor-pointer font-medium">{t("Daily usage")}</summary>
      <div className="grid gap-2 sm:grid-cols-2">
        {[...daten.tageswerte].reverse().map(day => <details key={day.tag} className="card-soft rounded-2xl p-4">
          <summary className="cursor-pointer text-sm"><span>{day.tag}</span><strong className="ml-3 tabular-nums">{day.erfasst ? tokens(day.gesamt) : t("No token measurements")}</strong></summary>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <dt>{t("Model calls")}</dt><dd>{zahl(day.aufrufe)}</dd>
            <dt>{t("Uncached input")}</dt><dd>{day.erfasst ? zahl(day.eingabe) : "–"}</dd>
            <dt>{t("Output including reasoning")}</dt><dd>{day.erfasst ? zahl(day.ausgabe) : "–"}</dd>
            <dt>{t("Cache reads")}</dt><dd>{day.erfasst ? zahl(day.cacheLesen) : "–"}</dd>
            <dt>{t("Reported cache writes")}</dt><dd>{day.erfasst ? zahl(day.cacheSchreiben) : "–"}</dd>
            <dt>{t("Reported live minutes")}</dt><dd>{day.liveSitzungen > day.liveOhneMesswert ? zahl(day.liveSekunden / 60) : "–"}</dd>
          </dl>
          {!day.erfasst && <p className="mt-2 text-xs text-muted-foreground">{t("Missing data cannot confirm zero usage.")}</p>}
          {(day.liveOhneMesswert > 0 || day.liveOffen > 0) && <p className="mt-2 text-xs text-[color:var(--warn)]">{t("Live sessions without measurements {missing} · without a confirmed end {open}. Totals may be incomplete.", {missing:zahl(day.liveOhneMesswert),open:zahl(day.liveOffen)})}</p>}
        </details>)}
      </div>
      </details>
      <details className="card-soft rounded-3xl p-5" open><summary className="cursor-pointer font-medium">{t("By model and activity")}</summary>
        <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{[t("Model / activity"), t("Calls"), t("Input"), t("Output"), t("Cache reads #2"), t("Cache writes"), t("Total")].map(h => <th key={h} className="p-2 whitespace-nowrap">{t(h)}</th>)}</tr></thead>
          <tbody>{daten.modelle.map(m => <tr key={`${m.provider}:${m.model}:${m.quelle}`} className="border-t border-border"><td className="p-2">{m.model}<div className="text-xs text-muted-foreground">{m.provider} · {source(m.quelle)}</div></td>{[m.aufrufe,m.eingabe,m.ausgabe,m.cacheLesen,m.cacheSchreiben,m.gesamt].map((v,i) => <td key={i} className="p-2 tabular-nums">{i === 4 && m.provider === "openai" ? t("Not reported separately") : zahl(v)}</td>)}</tr>)}</tbody></table></div>
        {!daten.modelle.length && <p className="mt-2 text-sm text-muted-foreground">{t("No model usage data for this period.")}</p>}
      </details>
      {daten.cacheHinweis && <p className="text-xs text-muted-foreground">{t(daten.cacheHinweis)}</p>}
      <details className="card-soft rounded-3xl p-5"><summary className="cursor-pointer font-medium">{t("Recent tasks · including subagents")}</summary>
        <p className="mt-3 text-xs text-muted-foreground">{t("Only complete usage records count toward the task total. A generated reply does not confirm success. Context sizes are in characters. A task without a recorded end may still be running, or the server may have restarted.")}</p>
        {(daten.auftraege ?? []).map(a => <details key={a.id} className="mt-3 border-t pt-3">
          <summary className="cursor-pointer text-sm">{stamp(a.gestartetAt)} · {source(a.quelle)} · {a.aufrufe.length > a.ohneMesswert ? tokens(a.gesamt) : t("No complete token record")} · {status(a.status)}</summary>
          <p className="my-2 text-xs break-all">{t("Task")} {a.id}{a.conversationId ? ` · Chat #${a.conversationId}` : ""} · {a.aufrufe.length === 1 ? t("1 call") : t("{count} calls",{count:zahl(a.aufrufe.length)})}
            {a.ohneMesswert > 0 && <> · {a.ohneMesswert === 1 ? t("1 incomplete record · partial total") : t("{count} incomplete records · partial total", {count:zahl(a.ohneMesswert)})}</>}</p>
          {a.aufrufe.map(c => <div key={c.id} className="mb-2 rounded-xl bg-background/50 p-3 text-xs space-y-1">
            <p>{c.model} · {source(c.quelle)} · {c.phase} · {c.status}</p>
            <p>{t("Input")} {c.eingabe == null ? t("unknown") : zahl(c.eingabe)} · {t("Output")} {c.ausgabe == null ? t("unknown") : zahl(c.ausgabe)} · {t("Cache reads")} {c.cacheLesen == null ? t("unknown") : zahl(c.cacheLesen)} · {t("written")} {c.cacheSchreiben == null ? t("not reported separately") : zahl(c.cacheSchreiben)}</p>
            <p>{t("Context in characters · instructions and knowledge {system}, conversation {history}, tool results {results}, tool descriptions {schema} · tools {tools}.",
              {system:zahl(c.kontext.systemZeichen),history:zahl(c.kontext.verlaufZeichen),results:zahl(c.kontext.ergebnisZeichen),schema:zahl(c.kontext.schemaZeichen),tools:zahl(c.kontext.werkzeuge)})}</p>
          </div>)}
        </details>)}
        {!daten.auftraege?.length && <p className="mt-3 text-sm">{t("No tasks with itemized measurements yet.")}</p>}
      </details>
      <div className="card-soft rounded-3xl p-5 space-y-2"><h3 className="font-medium">{t("Voice and calls")}</h3>
        <p className="text-xs text-muted-foreground">{t("GPT Live reports seconds. Minutes count toward the session’s UTC start day. The model table lists delegated work separately. These figures exclude Telnyx and ElevenLabs charges and older sessions.")}</p>
        {daten.liveModelle.length ? daten.liveModelle.map(l => <p key={`${l.model}:${l.quelle}`} className="text-sm">{source(l.quelle)} · {l.model} · <strong>{l.sitzungen <= l.ohneMesswert ? t("unknown") : l.sekunden === 60 ? t("1 minute") : t("{count} minutes", {count:zahl(l.sekunden / 60)})}</strong> · {l.sitzungen === 1 ? t("1 session") : t("{count} sessions",{count:zahl(l.sitzungen)})}
          {(l.ohneMesswert > 0 || l.offen > 0) && <> ({t("{missing} without measurements, {open} without a confirmed end",{missing:zahl(l.ohneMesswert),open:zahl(l.offen)})})</>}</p>) : <p className="text-sm text-muted-foreground">{t("No live sessions recorded yet.")}</p>}
      </div>

    </>}
  </section>;
}
