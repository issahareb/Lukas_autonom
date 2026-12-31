// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Activity, ArrowUpRight, Coins, KeyRound, RotateCw } from "lucide-react";
import { api } from "@/lib/lukas-api";
import { useLanguage } from "@/lib/i18n";
import { readAmount, useMoney } from "./work-budget";
import "./usage-card.css";

/*
 * Today in one dark panel: what is left, what it cost and what is running now. With an own API key
 * the balance is the limit. With a subscription the server sends a session and a week instead.
 */
type Window = { leftPercent: number; resetsAt: string; seconds: number };
export type Credit = {
  id: string; name: string; leftUsd: number | null; leftPercent: number | null; totalUsd: number | null; spentUsd: number | null;
  basis: "provider" | "entered" | null; asOf: string | null;
};
export type Limits = {
  now: string;
  plan: { name: string; session: Window; week: Window } | null;
  credits: Credit[];
  today: { usd: number; tokens: number; cachedPercent: number | null; calls: number; unpriced: number; since: string;
    breakdown?: { tokenUsd: number; searchUsd: number; searches: number; otherUsd: number } };
  running: { id: string; source: string; conversationId: number | null; startedAt: string; model: string | null; outputTokens: number; usd: number }[];
};
const SOURCES: Record<string, string> = {
  chat: "Chat", autonomie: "Autonomous work", telefon: "Phone calls", sprache: "Voice chat", reflexion: "Reflection", studio: "Studio", unteragent: "Subagent",
};
/** Below this share the bar turns red. */
const LOW = 10;

export function useLimits() {
  const [data, setData] = useState<Limits | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    try {
      const answer = await api<Limits>("/lukas/limits?since=" + encodeURIComponent(midnight.toISOString()));
      if (!Array.isArray(answer?.credits) || !answer.today || !Array.isArray(answer.running)) throw new Error();
      setData(answer); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  const busy = !!data?.running.length;
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void load(); }, busy ? 5_000 : 30_000);
    return () => clearInterval(timer);
  }, [load, busy]);
  return { data, failed, load };
}

export function duration(seconds: number, clock = false): string {
  const s = Math.max(0, Math.floor(seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  if (clock) return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(s % 60).padStart(2, "0");
  const d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m}min` : `${m}min`;
}

/** What is left. The line in the bar shows how much time is left, so a bar behind it runs out early. */
function Meter({ label, hint, percent, pace }: { label: string; hint?: ReactNode; percent: number; pace?: number }) {
  const { t } = useLanguage();
  const left = Math.max(0, Math.min(100, percent));
  return <div className="today-meter" data-low={left < LOW || undefined}>
    <div><span>{label}</span>{hint && <small>{hint}</small>}<strong>{t("{percent} % left", { percent: left })}</strong></div>
    <span className="today-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left}>
      <i style={{ transform: `scaleX(${left / 100})` }} />
      {pace !== undefined && <b style={{ left: `${Math.max(1, Math.min(99, pace * 100))}%` }} />}
    </span>
  </div>;
}

function EnterCredit({ credit, onSaved }: { credit: Credit; onSaved: () => Promise<void> }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [state, setState] = useState<"" | "invalid" | "failed" | "saving">("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const usd = readAmount(amount);
    if (usd === null) return setState("invalid");
    setState("saving");
    try {
      await api("/lukas/limits/credit/" + credit.id, { method: "PUT", body: { usd } });
      setAmount(""); setOpen(false); setState(""); await onSaved();
    } catch { setState("failed"); }
  };
  if (!open) return <button type="button" className="today-link" onClick={() => setOpen(true)}>{credit.basis ? t("Balance topped up?") : t("Enter balance")}</button>;
  return <form className="today-form" onSubmit={save}>
    <label>{t("Current balance at {name} in US dollars", { name: credit.name })}
      <input autoFocus inputMode="decimal" maxLength={9} value={amount} onChange={e => { setAmount(e.target.value); setState(""); }} aria-invalid={state === "invalid" || undefined} />
    </label>
    <button type="submit" disabled={state === "saving"}>{state === "saving" ? t("Saving …") : t("Save")}</button>
    <button type="button" className="today-link" onClick={() => { setOpen(false); setState(""); }}>{t("Cancel")}</button>
    {(state === "invalid" || state === "failed") && <p role="alert">{state === "invalid" ? t("Please enter an amount such as 25 or 12.50.") : t("Could not save the balance.")}</p>}
  </form>;
}

function Balance({ credit, onSaved }: { credit: Credit; onSaved: () => Promise<void> }) {
  const { t, locale } = useLanguage();
  const money = useMoney();
  const known = credit.leftUsd !== null && credit.leftPercent !== null;
  return <div className="today-credit">
    {known
      ? <>
        <Meter label={credit.name} hint={money(Math.floor(credit.leftUsd! * 100 + 1e-6) / 100)} percent={credit.leftPercent!} />
        <small>{credit.basis === "provider"
          ? t("of {total}, limit of your key", { total: money(credit.totalUsd!) })
          : t("of {total} since {date}, calculated from list prices", { total: money(credit.totalUsd!), date: new Date(credit.asOf!).toLocaleDateString(locale, { day: "numeric", month: "long" }) })}</small>
      </>
      : <><p className="today-name">{credit.name}</p><small>{t("The provider does not tell the balance. Enter it once and Lukas subtracts every call.")}</small></>}
    {credit.basis !== "provider" && <EnterCredit credit={credit} onSaved={onSaved} />}
  </div>;
}

export function TodayPanel({ onMore }: { onMore?: () => void }) {
  const { t, locale } = useLanguage();
  const money = useMoney();
  const { data, failed, load } = useLimits();
  // The clock of the server counts. A phone that is a minute off must not show a wrong duration.
  const offset = useRef(0);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { if (data) offset.current = new Date(data.now).getTime() - Date.now(); }, [data]);
  const busy = !!data?.running.length;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const since = (at: string) => (Math.max(clock, Date.now()) + offset.current - new Date(at).getTime()) / 1000;
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const cents = (usd: number) => usd > 0 && usd < 0.01 ? "< " + money(0.01) : money(Math.round(usd * 100) / 100);
  const quota = (label: string, w: Window) => {
    const rest = -since(w.resetsAt);
    return <Meter label={label} hint={<><RotateCw size={11} aria-hidden="true" /> {duration(rest)}</>} percent={w.leftPercent} pace={rest / w.seconds} />;
  };

  return <section className="today" aria-labelledby="today-title">
    <header>
      <h2 id="today-title">{t("Today")}</h2>
      {failed && data && <small role="status">{t("Not up to date")}</small>}
      {onMore && <button type="button" onClick={onMore} aria-label={t("Usage details")}><ArrowUpRight size={18} aria-hidden="true" /></button>}
    </header>
    {!data ? <p className="today-empty" role="status">{failed ? t("Usage unavailable") : t("Loading usage …")}</p> : <div className="today-grid">
      <article>
        <h3><KeyRound size={15} aria-hidden="true" />{data.plan ? "Lukas" : t("Balance")}{data.plan && <em>{data.plan.name}</em>}</h3>
        {data.plan
          ? <>{quota(t("Session"), data.plan.session)}{quota(t("Week"), data.plan.week)}</>
          : data.credits.length
            ? data.credits.map(credit => <Balance key={credit.id} credit={credit} onSaved={load} />)
            : <p className="today-empty">{t("No paid AI provider is connected. Your own models cost nothing here.")}</p>}
      </article>
      <article>
        <h3><Coins size={15} aria-hidden="true" />{t("Spending")}</h3>
        <p className="today-sum"><strong>{cents(data.today.usd)}</strong><small>{t("API value")}</small></p>
        {data.today.cachedPercent !== null && <span className="today-bar" aria-hidden="true"><i style={{ transform: `scaleX(${data.today.cachedPercent / 100})` }} /></span>}
        <small>{t("{count} tokens", { count: compact.format(data.today.tokens) })}{data.today.cachedPercent !== null && " · " + t("{percent} % from cache", { percent: data.today.cachedPercent })}</small>
        {data.today.breakdown && <details className="today-costs">
          <summary>{t("Cost breakdown")}</summary>
          <small>{t("Token estimate")} · {cents(data.today.breakdown.tokenUsd)}</small>
          {data.today.breakdown.searches > 0 && <small>{t("Metered web searches ({count})", { count: data.today.breakdown.searches })} · {cents(data.today.breakdown.searchUsd)}</small>}
          {data.today.breakdown.otherUsd > 0 && <small>{t("Other amounts including older combined receipts")} · {cents(data.today.breakdown.otherUsd)}</small>}
        </details>}
        {data.today.unpriced > 0 && <small>{data.today.unpriced === 1 ? t("1 call without a known price is not included.") : t("{count} calls without a known price are not included.", { count: data.today.unpriced })}</small>}
      </article>
      <article className="today-now" data-busy={busy || undefined}>
        <h3><Activity size={15} aria-hidden="true" />{t("Now")}{busy && <i aria-hidden="true" />}</h3>
        {busy
          ? <ul>{data.running.map(job => <li key={job.id}>
            <span>{t(SOURCES[job.source] ?? "Other work")}</span><time>{duration(since(job.startedAt), true)}</time>
            <small>{[job.model, job.outputTokens > 0 && t("{count} written", { count: compact.format(job.outputTokens) }), job.usd > 0 && cents(job.usd)].filter(Boolean).join(" · ") || t("Just started")}</small>
          </li>)}</ul>
          : <p className="today-empty">{t("Nothing is running right now.")}</p>}
      </article>
    </div>}
  </section>;
}
