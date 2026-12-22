// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChartNoAxesCombined, Coins, Copy, FileUp, Link2, X } from "lucide-react";
import type { Feed, Snapshot } from "@workspace/lukas-core/home-metrics";
import { useLanguage } from "@/lib/i18n";
import { HistoryLine } from "@/components/history-line";

const base = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";
type Source = { snapshot: Snapshot | null; receivedAt: string | null; revision: number; connected: boolean; synced: boolean };
type Sources = Partial<Record<Feed, Source>>;
type Preview = { csv: string; report: Snapshot; revision: number };

class RequestError extends Error {
  constructor(public code: string, public row?: number) { super(code); }
}

async function request(path = "", body?: string, revision?: number) {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(base + "/lukas/home-metrics" + path, {
    method: path ? "POST" : "GET", cache: "no-store", redirect: "error", body,
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body !== undefined && { "Content-Type": "text/csv;charset=utf-8" }),
      ...(revision !== undefined && { "If-Match": String(revision) }),
    },
  });
  if (response.status === 422) {
    const { code, row } = await response.json();
    throw new RequestError(code, row);
  }
  if (!response.ok) throw new RequestError(String(response.status));
  return response.json();
}

export function useHomeReports(enabled: boolean) {
  const [sources, setSources] = useState<Sources>();
  const [failed, setFailed] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++version.current;
    try {
      const result = await request();
      if (id === version.current) { setSources(result); setFailed(false); }
    } catch { if (id === version.current) setFailed(true); }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const update = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      version.current++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [enabled, refresh]);
  return { sources, failed, refresh };
}

type Reports = ReturnType<typeof useHomeReports>;
const title = (feed: Feed) => feed === "revenue" ? "Revenue" : "Ad campaigns";
const columns = (feed: Feed) => feed === "revenue" ? "date;amount;currency" :
  "date;campaign;spend;clicks;conversions;currency";
const example = (feed: Feed) => feed === "revenue" ? "2026-01-01;120.50;EUR" :
  "2026-01-01;Search;25.00;94;3;EUR";

function Summary({ report, details = false }: { report: Snapshot; details?: boolean }) {
  const { t, locale } = useLanguage();
  const money = (value: number) => (value / 100).toLocaleString(locale, { style: "currency", currency: report.currency });
  const date = (value: string) => new Date(value).toLocaleDateString(locale, { timeZone: "UTC" });
  const ads = report.campaigns;
  const conversions = ads?.reduce((n, item) => n + item.conversions, 0) ?? 0;
  return <div className="home-summary">
    <strong>{money(report.cents)}</strong>
    <small>{ads && t("Ad spend") + " · "}{date(report.from)}{report.from !== report.to && " – " + date(report.to)}</small>
    {ads ? <>
      <p>{t("{count} clicks", { count: ads.reduce((n, item) => n + item.clicks, 0) })} · {t("{count} conversions", { count: conversions })}</p>
      {conversions > 0 && <small>{t("Cost per conversion")} · {money(report.cents / conversions)}</small>}
      {details && <ul>{ads.map(item => <li key={item.name}><b>{item.name}</b> · {money(item.cents)}
        <small>{t("{count} clicks", { count: item.clicks })} · {t("{count} conversions", { count: item.conversions })}</small>
      </li>)}</ul>}
    </> : <>
      <HistoryLine werte={report.daily.slice(-30).map(day => day.cents)} label={t("Last 30 reported daily totals")} />
      <small>{t("{count} reported days", { count: report.daily.length })}</small>
      {details && <ul>{report.daily.slice().reverse().map(day =>
        <li key={day.date}>{date(day.date)} · {money(day.cents)}</li>)}</ul>}
    </>}
  </div>;
}

export function ReportTile({ feed, reports, open }: { feed: Feed; reports: Reports; open: () => void }) {
  const { t, locale } = useLanguage();
  const source = reports.sources?.[feed];
  const Icon = feed === "revenue" ? Coins : ChartNoAxesCombined;
  return <button type="button" className="kachel report-tile" onClick={open}>
    <span className="kachel-kopf">
      <span className="kachel-symbol"><Icon size={18}/></span>
      <span className="kachel-titel">{t(title(feed))}</span><ArrowUpRight size={18} className="kachel-pfeil"/>
    </span>
    {source?.snapshot ? <Summary report={source.snapshot}/> : <span className="report-empty">
      {reports.failed ? t("Data unavailable") : !reports.sources ? t("Loading") :
        source?.connected ? t("Waiting for the first update") : t("Upload CSV or connect a source")}
    </span>}
    {source?.receivedAt && <small>{source.connected ? source.synced ? t("Feed enabled") : t("Waiting for the first update") : t("Saved report")} · {new Date(source.receivedAt).toLocaleString(locale)}</small>}
    {reports.failed && source?.snapshot && <small>{t("Refresh failed. Showing saved values.")}</small>}
  </button>;
}

export function ReportDialog({ feed, reports, close }: { feed: Feed; reports: Reports; close: () => void }) {
  const { t, locale } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const source = reports.sources?.[feed];
  const revision = source?.revision ?? 0;
  const endpoint = location.origin + base + "/home-feed/" + feed;
  const secure = location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function message(err: unknown) {
    const codes: Record<string, string> = {
      HEADER: "Use exactly the columns shown below.", ROWS: "Use 1–5,000 rows and up to 200 campaigns.",
      CURRENCY: "Use a single currency per file (EUR, USD, GBP or CHF).",
      DUPLICATE: "Duplicate day or campaign. Combine the rows first.",
      DATE: "Use a valid date (YYYY-MM-DD or DD.MM.YYYY).",
      NAME: "Check the campaign name.", NUMBER: "Check the numbers. Do not use thousands separators.",
      FILE: "Use a UTF-8 CSV up to 512 KB.", "409": "Data changed. Refresh and preview the file again.",
    };
    if (err instanceof RequestError && Object.hasOwn(codes, err.code))
      return (err.row ? t("Row {row}", { row: err.row }) + " · " : "") + t(codes[err.code]);
    return t("Request failed. Check the current status before trying again.");
  }
  async function act(action: "preview" | "connect" | "disconnect" | "import" | "clear", file?: File) {
    if (busy) return;
    if (action === "clear" && !window.confirm(t("Delete this saved report permanently?"))) return;
    if (action === "disconnect" && !window.confirm(t("Revoke the feed key and keep the last report?"))) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const path = "/" + feed + "/" + action;
      if (action === "preview" && file) {
        setPreview(undefined);
        if (file.size > 524288 || !file.size) throw new RequestError("FILE");
        const csv = await file.text();
        const report = await request(path, csv);
        setPreview({ csv, report, revision });
      } else {
        if (action === "import" && !preview) throw new RequestError("FILE");
        const result = await request(path, action === "import" ? preview?.csv : undefined,
          action === "import" ? preview?.revision : revision);
        setSecret(result.token ?? "");
        setPreview(undefined);
        setNotice(t("Changes saved"));
        await reports.refresh();
      }
    } catch (err) {
      setError(message(err)); setPreview(undefined);
      await reports.refresh();
    } finally { setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice(t("Copied")); }
    catch { setError(t("Select and copy the value manually.")); }
  }
  const available = !!reports.sources && !reports.failed;
  return <dialog className="home-dialog" ref={dialog} aria-labelledby="report-name"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="report-name">{t(title(feed))}</h2>
      <button type="button" aria-label={t("Close")} disabled={busy} onClick={close}><X size={20}/></button>
    </header>
    {feed === "campaigns" && <p>{t("Reporting only. Lukas cannot change ads or budgets here.")}</p>}
    {feed === "campaigns" && <a className="underline" href={import.meta.env.BASE_URL+"plugins"}>Google Ads · Meta Ads →</a>}
    {reports.failed && <button onClick={reports.refresh}>{t("Reload")}</button>}
    {source?.snapshot && !preview && <>
      <Summary report={source.snapshot} details/>
      <small>{t("Last import")} · {new Date(source.receivedAt!).toLocaleString(locale)}</small>
    </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="report-error" role="alert">{error}</p>}
    {secret && <>
      <p>{t("Copy the write-only key now. It will only be shown once. Never paste it into chat.")}</p>
      <code>{secret}</code><button onClick={() => copy(secret)}><Copy size={16}/> {t("Copy key")}</button>
    </>}
    <fieldset disabled={busy || !available}>
      {preview ? <>
        <h3>{t("Check import")} · {t("{count} rows", { count: preview.report.rows })}</h3>
        <Summary report={preview.report} details/>
        <p>{t("Saving replaces the whole report for this widget.")}</p>
        <button className="home-primary" onClick={() => act("import")}>{t("Save report")}</button>
        <button onClick={() => setPreview(undefined)}>{t("Cancel")}</button>
      </> : <>
        <details open={!source?.snapshot && !source?.connected}>
          <summary>{t("CSV format")}</summary>
          <p>{feed === "revenue" ? t("One total per day. Refunds may be negative.") :
            t("One row per campaign and day. Use whole clicks and conversions.")}</p>
          <code>{columns(feed)}<br/>{example(feed)}</code>
          <a download={feed + ".csv"} href={"data:text/csv;charset=utf-8," + encodeURIComponent(columns(feed) + "\n")}>{t("Download empty template")}</a>
          <p>{t("UTF-8 · up to 512 KB · no customer data. Preview runs on your Lukas server.")}</p>
        </details>
        {!source?.connected && <>
          <label className="home-primary report-upload"><FileUp size={17}/>{t("Choose CSV")}
            <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values"
              onChange={event => {
                const file = event.target.files?.[0]; event.target.value = "";
                if (file) void act("preview", file);
              }}/>
          </label>
          {source?.snapshot && <button onClick={() => act("clear")}>{t("Delete report")}</button>}
        </>}
        <h3><Link2 size={17}/> {t("Automatic updates")}</h3>
        <p>{t("Your source must send a complete CSV on a schedule. Each delivery replaces this widget’s report, even when your phone is offline.")}</p>
        {secure && <details>
          <summary>{t("Set up iPhone Shortcuts")}</summary>
          <p>{t("Save your CSV to Files. In Shortcuts, create a time-of-day automation that gets this file. Select Run Immediately.")}</p>
          <p>{t("Format Current Date as ISO 8601 with time and time zone.")}</p>
          <p>{t("Add Get Contents of URL. Paste the destination URL below, set POST and use the CSV as the File request body.")}</p>
          <code>Content-Type: text/csv<br/>Authorization: Bearer KEY<br/>X-Snapshot-Time: TIMESTAMP</code>
          <p>{t("Replace KEY with this widget’s write-only key and TIMESTAMP with the formatted date. Keep the shortcut private and run it once to verify the last import.")}</p>
          <p>{t("This automation needs your iPhone online. A scheduled server export works independently of your phone.")}</p>
        </details>}
        {source?.connected ? <>
          <code>{endpoint}</code>
          <button onClick={() => copy(endpoint)}>{t("Copy destination URL")}</button>
          <p>{t("POST text/csv with Authorization: Bearer KEY and X-Snapshot-Time in ISO 8601 or Unix milliseconds. Disconnect before importing manually.")}</p>
          <button onClick={() => act("disconnect")}>{t("Disconnect source")}</button>
        </> : secure ? <button onClick={() => act("connect")}>{t("Create feed key")}</button> :
          <p>{t("Use HTTPS to connect a source.")}</p>}
      </>}
    </fieldset>
  </dialog>;
}
