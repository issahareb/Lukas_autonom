// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { t as translate, useSprache as useLanguage } from "@/lib/i18n";
import { useEffect, useState } from "react";

type Metrics = {
  fetchedAt: string;
  rangeDays: number;
  summary: { sessions: number; pageviews: number; avgScrollDepth: number; avgActiveSecondsPerSession: number };
  clicks: { target: string; clicks: number; sessions: number }[];
  forms?: { kind: string; starts: number; attempts: number; successes: number; errors: number; startedSessions: number; successSessions: number }[];
  funnel: { formStartSessions: number; formSubmitSessions: number; bookings: number };
};
const actions: Record<string, string> = { phone: "Anruf", email: "E-Mail", whatsapp: "WhatsApp", google_maps: "Google Maps" };
const positions: Record<string, string> = { hero: "Hero", header: "Header", menu: "Menü", footer: "Footer", content: "Seiteninhalt", contact: "Kontaktformular" };
const formLabels: Record<string, string> = { contact: "Kontaktformular", legacy: "Ältere Messung ohne Zuordnung" };
const buttons: Record<string, string> = { menu_open: "Menü öffnen", menu_close: "Menü schließen", booking_cta: "Buchen", services_nav: "Leistungen", faq_menu: "FAQ im Menü" };
export function clickLabel(target: string): string {
  if (buttons[target]) return translate(buttons[target]);
  if (actions[target]) return translate("{v1} · unknown position", { v1: translate(actions[target]) });
  for (const key of Object.keys(actions)) {
    if (target.startsWith(key + "_")) return `${translate(actions[key])} · ${translate(positions[target.slice(key.length + 1)] ?? "Seiteninhalt")}`;
  }
  return target;
}
/*
 * Evaluation of a website with its own statistical interface (LUKAS_WEBSITES_EXTERN).
 */
export default function ExternalWebsiteStats({ site }: { site: string }) {
  const { t, locale } = useLanguage();
  const [days, setDays] = useState(30);
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<Metrics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {const timer=setInterval(()=>{if(document.visibilityState==='visible')setRefresh(v=>v+1)},15000);return()=>clearInterval(timer)}, []);
  useEffect(() => setData(null), [days]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    const token = localStorage.getItem("lukas_token");
    fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/lukas/websites/extern/analytics?site=${encodeURIComponent(site)}&days=${days}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw Error("unavailable");
      const value = await response.json();
      if (!value.summary || !value.funnel || !Array.isArray(value.clicks) || !value.fetchedAt) throw Error("invalid data");
      if (!controller.signal.aborted) setData(value);
    }).catch(() => { if (!controller.signal.aborted) setError(t("Could not load metrics for {v1}. Please try again.", { v1: site })); });
    return () => controller.abort();
  }, [days, refresh, site]);
  return <section className="card-soft rounded-3xl p-5" aria-labelledby="extern-stats-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="extern-stats-heading" className="font-semibold">{site}</h2><p className="text-xs text-muted-foreground mt-1">{t("Saved inquiries and website tracking")}</p></div>
      <div className="flex items-center gap-2">
        <select aria-label={t("Reporting period")} value={days} onChange={e => setDays(Number(e.target.value))} className="rounded-xl border bg-background px-3 py-2 text-sm">
          {[7, 30, 90, 180].map(day => <option key={day} value={day}>{t("Last")} {day} {t("days")}</option>)}
        </select>
        <button onClick={() => setRefresh(v => v + 1)} className="rounded-xl border px-3 py-2 text-sm">{t("Refresh")}</button>
      </div>
    </div>
    {error ? <p role="alert" className="mt-4 text-sm text-destructive">{error}</p> : !data ? <p role="status" className="mt-4 text-sm text-muted-foreground">{t("Loading metrics …")}</p> : <>
      <div className="rounded-2xl border border-border/60 p-4 mt-5" aria-label={t("Saved inquiries")}>
        <h3 className="text-sm font-medium">{t("Saved inquiries")}</h3>
        <p className="text-3xl font-semibold tabular-nums mt-1">{data.funnel.bookings.toLocaleString(locale)}</p>
        <p className="text-xs text-muted-foreground mt-2 leading-relaxed">{t("These inquiries were saved by the website regardless of tracking consent. Direct emails are excluded. This count does not confirm email delivery.")}</p>
      </div>
      <h3 className="font-medium mt-6">{t("Website tracking with consent")}</h3>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 my-5">
        {[[t("Recorded visits"), data.summary.sessions], [t("Page views"), data.summary.pageviews], [t("Visits with a form started"), data.funnel.formStartSessions], [t("Visits with a successful submission"), data.funnel.formSubmitSessions]].map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold tabular-nums">{Number(value).toLocaleString(locale)}</p></div>)}
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">{t("A visit with multiple submissions counts once above. Tracking excludes visitors who decline, enable Do Not Track or block tracking, so these numbers cover only some inquiries.")}</p>
      <h3 className="font-medium mt-6 mb-2">{t("Recorded form events")}</h3>
      {data.forms?.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-muted-foreground text-xs"><th className="text-left py-2 pr-3 font-medium">{t("Form")}</th><th className="text-right px-2 font-medium">{t("Started")}</th><th className="text-right px-2 font-medium">{t("Attempts")}</th><th className="text-right px-2 font-medium">{t("Successful")}</th><th className="text-right font-medium">{t("Error")}</th></tr></thead><tbody>{data.forms.map(row => <tr key={row.kind} className="border-t border-border/50"><td className="py-3 pr-3 min-w-36">{Object.hasOwn(formLabels, row.kind) ? t(formLabels[row.kind]) : row.kind}</td>{[row.starts, row.kind === "legacy" ? null : row.attempts, row.successes, row.kind === "legacy" ? null : row.errors].map((value, index) => <td key={index} className="text-right px-2 tabular-nums">{value === null ? "–" : value.toLocaleString(locale)}</td>)}</tr>)}</tbody></table></div> : <p className="text-sm text-muted-foreground">{t("No form events in this period.")}</p>}
      <p className="text-xs text-muted-foreground mt-2 mb-6 leading-relaxed">{t("Each attempt and outcome counts separately, with tracking consent only. “Successful” means the server acknowledged the inquiry. Email delivery is unverified. Errors count failed submissions. Older measurements omit attempts and errors.")}</p>
      {data.clicks.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><caption className="text-left font-medium mb-2">{t("Which buttons do people click?")}</caption><thead><tr className="text-muted-foreground text-xs"><th className="text-left py-2 font-medium">{t("Button / position")}</th><th className="text-right px-2 font-medium">{t("Clicks")}</th><th className="text-right font-medium">{t("Visits")}</th></tr></thead><tbody>{data.clicks.map(row => <tr key={row.target} className="border-t border-border/50"><td className="py-3 pr-2">{clickLabel(row.target)}</td><td className="text-right px-2 tabular-nums">{row.clicks.toLocaleString(locale)}</td><td className="text-right tabular-nums">{row.sessions.toLocaleString(locale)}</td></tr>)}</tbody></table></div> : <p className="text-sm text-muted-foreground">{t("No button clicks recorded in this period.")}</p>}
      <p className="text-xs text-muted-foreground mt-4">{t("Retrieved")} {new Date(data.fetchedAt).toLocaleString(locale)} {t("· Period covers the last")} {data.rangeDays} {t("days up to retrieval, regardless of calendar month.")}</p>
    </>}
    <p className="text-xs text-muted-foreground mt-3 leading-relaxed">{t("Visits and clicks are recorded only with consent. Call clicks do not confirm a phone conversation. Each click counts separately. “Visits” counts the corresponding sessions. Older clicks have no recorded button position.")}</p>
  </section>;
}
