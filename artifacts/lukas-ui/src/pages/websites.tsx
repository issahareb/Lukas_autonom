// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./websites.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Check, Copy, Info, Plus, SearchCheck, Sparkles, ThumbsUp, Trash2, TriangleAlert } from "lucide-react";
import ExternalWebsiteStats from "@/components/external-site-stats";
import WebsiteActivity from "@/components/website-activity";
import { Error as ErrorNote, Loading, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { queueChat } from "@/lib/chat-draft";
import { useLanguage } from "@/lib/i18n";
import { websiteFindings, type WebsiteNumbers } from "@/lib/website-findings";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
type Website = { domain: string; art: "eigen" | "extern"; id?: number; schluessel?: string; letzteDaten?: string | null };

async function request(path: string, method = "GET", body?: unknown) {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(`${BASE}/api/lukas/websites${path}`, {
    method, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { "Content-Type": "application/json" }) },
  });
  const value = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new globalThis.Error(typeof value?.error === "string" ? value.error : "");
  return value;
}

/** Visitors cannot reach a Lukas that runs only on this computer. */
const onlyHere = () => /^(?:localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(window.location.hostname) || window.location.protocol !== "https:";

function ConnectForm({ onConnected, onCancel }: { onConnected: (website: Website) => void; onCancel?: () => void }) {
  const { t, sprache: language } = useLanguage();
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="website-karte" onSubmit={async e => {
      e.preventDefault();
      if (!domain.trim() || busy) return;
      setBusy(true); setError("");
      try { onConnected(await request("", "POST", { domain, sprache: language })); }
      catch (err) { setError((err instanceof globalThis.Error && err.message) || t("Could not connect the website. Please try again.")); }
      finally { setBusy(false); }
    }}>
      <h2>{t("Connect your website")}</h2>
      <p>{t("Lukas then shows visits, clicks, forms and exits, and tells you in plain words what to improve. All you need is the address and one line of code on your website.")}</p>
      <div className="website-feld">
        <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={300} value={domain} onChange={e => setDomain(e.target.value)}
          placeholder="beispiel.de" aria-label={t("Address of your website")} />
        <Button type="submit" size="lg" disabled={!domain.trim() || busy}>{busy ? t("Connecting …") : t("Connect")}</Button>
        {onCancel && <Button type="button" size="lg" variant="ghost" onClick={onCancel}>{t("Cancel")}</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function CodeLine({ code }: { code: string }) {
  const { t } = useLanguage();
  const [state, setState] = useState<"" | "copied" | "failed">("");
  useEffect(() => { if (!state) return; const timer = setTimeout(() => setState(""), 2500); return () => clearTimeout(timer); }, [state]);
  return (
    <div className="website-code">
      <pre>{code}</pre>
      <Button type="button" size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(code); setState("copied"); } catch { setState("failed"); } }}>
        {state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{state === "copied" ? t("Copied") : t("Copy code")}
      </Button>
      {state === "failed" && <p role="status">{t("Could not copy. Select the line and copy it by hand.")}</p>}
    </div>
  );
}

function SetupSteps({ website }: { website: Website }) {
  const { t } = useLanguage();
  const [own, setOwn] = useState(false);
  const code = `<script src="${window.location.origin}${BASE}/lukas-visits.js" data-site="${website.schluessel}"${own ? ' data-consent="own"' : ""} async></script>`;
  return (
    <ol className="website-schritte">
      <li>
        <h3>{t("Who asks the visitors?")}</h3>
        <p>{t("Nothing is counted before a visitor agrees.")}</p>
        <fieldset className="website-wahl">
          <legend className="sr-only">{t("Who asks the visitors?")}</legend>
          <label><input type="radio" name="consent" checked={!own} onChange={() => setOwn(false)} /><strong>{t("Lukas shows a small question")}</strong><span>{t("“Decline” and “Allow” at the bottom of the page. Suits websites without a cookie banner.")}</span></label>
          <label><input type="radio" name="consent" checked={own} onChange={() => setOwn(true)} /><strong>{t("My website already has a consent banner")}</strong><span>{t("Your banner starts the counting with lukasVisits.start() and ends it with lukasVisits.stop().")}</span></label>
        </fieldset>
      </li>
      <li>
        <h3>{t("Add this line to your website")}</h3>
        <p>{t("Place it on every page, right before </body>. In WordPress, Shopify, Wix and others it belongs into the field for custom code or footer scripts.")}</p>
        <CodeLine code={code} />
      </li>
      <li>
        <h3>{t("Mention it in your privacy policy")}</h3>
        <p>{t("Counted are pages, clicks, scrolling and form steps with a random visit number for 90 days. Text that visitors type and their names are never recorded. A link with data-lukas-visits lets visitors change their choice.")}</p>
      </li>
    </ol>
  );
}

function Findings({ data, domain }: { data: WebsiteNumbers | null; domain: string }) {
  const { t } = useLanguage();
  const [, navigate] = useLocation();
  const ask = (question: string) => { queueChat(question, "send"); navigate("/chat"); };
  if (!data) return null;
  const found = websiteFindings(data, t);
  const icons = { problem: TriangleAlert, good: ThumbsUp, info: Info };
  return (
    <section className="website-karte website-befunde" aria-labelledby="website-befunde">
      <h2 id="website-befunde">{t("What stands out")}</h2>
      {found === null ? <p>{t("There are too few visits for a reliable statement. From 20 visits in this period, Lukas shows here what stands out.")}</p>
        : !found.length ? <p>{t("Nothing unusual in this period.")}</p>
        : <ul>{found.map(({ kind, text, hint }) => { const Icon = icons[kind]; return <li key={text} data-art={kind}><Icon size={20} aria-hidden="true" /><span>{text}</span>{hint && <small>{hint}</small>}</li>; })}</ul>}
      <div className="website-feld">
        {found !== null && <Button type="button" onClick={() => ask(t("Analyze my website {v1} for the last {v2} days. Tell me in plain words what stands out and name the three most important improvements.", { v1: domain, v2: data.days }))}><Sparkles aria-hidden="true" />{t("Let Lukas analyze it")}</Button>}
        <Button type="button" variant="outline" onClick={() => ask(t("Look at https://{v1} and check for visitors on a phone: is it clear what is offered, what is missing, and how can it be found better? Name the most important points first.", { v1: domain }))}><SearchCheck aria-hidden="true" />{t("Let Lukas check the page")}</Button>
      </div>
    </section>
  );
}

function OwnWebsite({ website, onRemoved }: { website: Website; onRemoved: () => void }) {
  const { t, locale } = useLanguage();
  const [data, setData] = useState<WebsiteNumbers | null>(null);
  const [setup, setSetup] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const receives = Boolean(website.letzteDaten);
  const status = receives
    ? t("Receiving data, last {v1}", { v1: formatDistanceToNow(new Date(website.letzteDaten!), { addSuffix: true, locale: locale === "de-DE" ? de : enUS }) })
    : website.id ? t("Waiting for the first visit") : t("No visits recorded yet");
  const remove = async () => {
    if (!window.confirm(t("Remove {v1}? All numbers of this website are deleted. This cannot be undone.", { v1: website.domain }))) return;
    setRemoving(true); setError("");
    try { await request(`/${website.id}`, "DELETE"); onRemoved(); }
    catch (err) { setError((err instanceof globalThis.Error && err.message) || t("Could not remove the website. Please try again.")); setRemoving(false); }
  };
  const showSetup = Boolean(website.schluessel) && (setup || !receives);
  return <>
    <section className="website-karte" aria-label={website.domain}>
      <div className="website-fuss">
        <span className="website-stand" data-empfaengt={receives || undefined} data-wartet={(!receives && Boolean(website.id)) || undefined} role="status">{status}</span>
        {website.id && <div>
          {receives && <Button type="button" size="sm" variant="outline" aria-expanded={setup} onClick={() => setSetup(value => !value)}>{t("Show the code")}</Button>}
          <Button type="button" size="sm" variant="outline" disabled={removing} onClick={() => void remove()}><Trash2 aria-hidden="true" />{t("Remove")}</Button>
        </div>}
      </div>
      {!website.id && <p>{t("This website is set up in the settings of the server Lukas runs on.")}</p>}
      {error && <p role="alert">{error}</p>}
      {showSetup && onlyHere() && <p role="note">{t("This Lukas has no public https address yet. Your visitors’ browsers cannot reach it, so no numbers will arrive.")}</p>}
      {showSetup && <SetupSteps website={website} />}
    </section>
    {receives && <Findings data={data} domain={website.domain} />}
    {(receives || !website.id) && <WebsiteActivity site={website.domain} onData={setData} />}
  </>;
}

export default function Websites() {
  const { t } = useLanguage();
  const [websites, setWebsites] = useState<Website[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request_ = ++latest.current;
    try {
      const value = await request("");
      if (!Array.isArray(value?.websites)) throw new globalThis.Error();
      if (request_ === latest.current) { setWebsites(value.websites); setFailed(false); }
    } catch { if (request_ === latest.current) setFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    // So the page notices by itself that the first visit arrived.
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => { latest.current++; clearInterval(timer); };
  }, [load]);
  const tabs = useRef<HTMLDivElement>(null);
  const current = websites?.find(website => website.domain === chosen) ?? websites?.[0];
  // On a phone the row is wider than the screen.
  useEffect(() => { tabs.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [current?.domain]);
  const connected = (website: Website) => { latest.current++; setWebsites(all => [...(all ?? []).filter(w => w.domain !== website.domain), website]); setChosen(website.domain); setAdding(false); };
  return (
    <Page
      titel="Websites"
      unterzeile={t("Visits, clicks and inquiries on your websites, and what you can make of them.")}
      aktionen={current && !adding && <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden="true" />{t("Connect a website")}</Button>}
      unterKopf={websites && websites.length > 1 && (
        <div ref={tabs} className="segmente segmente--klein" role="group" aria-label={t("Choose website")}>
          {websites.map(({ domain }) => <button key={domain} type="button" aria-pressed={domain === current?.domain} onClick={() => { setChosen(domain); setAdding(false); }}>{domain}</button>)}
        </div>
      )}
    >
      <div className="websites">
        {failed && <ErrorNote text={t("Could not load your websites.")} />}
        {!websites && !failed && <Loading />}
        {websites && (adding || !current) && <ConnectForm onConnected={connected} onCancel={current ? () => setAdding(false) : undefined} />}
        {current && !adding && (current.art === "extern"
          ? <ExternalWebsiteStats key={current.domain} site={current.domain} />
          : <OwnWebsite key={current.domain} website={current} onRemoved={() => { setChosen(""); setWebsites(all => all?.filter(w => w.domain !== current.domain) ?? null); void load(); }} />)}
      </div>
    </Page>
  );
}
