// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, CalendarClock, ChartNoAxesCombined, ChevronDown, Coins,
  Inbox, Phone, Plus, SlidersHorizontal, Target, X, type LucideIcon } from "lucide-react";
import { motion } from "framer-motion";
import { useLocation } from "wouter";
import type { Feed } from "@workspace/lukas-core/home-metrics";
import type { PhoneStatus } from "@/hooks/use-cockpit";
import { useLanguage } from "@/lib/i18n";
import { ReportDialog, ReportTile, useHomeReports } from "./home-reports";
import "./home-widgets.css";

const titles = {
  suggestions: "Suggestions", revenue: "Revenue", campaigns: "Ad campaigns",
  focus: "Current focus", phone: "Phone", website: "Website", usage: "Usage today",
  goals: "What Lukas is working on", memory: "Recently recorded",
};
type Widget = keyof typeof titles;
type Existing = Exclude<Widget, Feed | "suggestions">;
const all = Object.keys(titles) as Widget[];
// The start page already offers prompts above. The deck stays available under "Customize widgets".
const defaults = all.filter(key => !["suggestions", "revenue", "campaigns"].includes(key));
const layoutKey = "lukas.home.widgets.v1";

function loadLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(layoutKey) ?? "null");
    if (Array.isArray(saved) && saved.every(key => typeof key === "string" && Object.hasOwn(titles, key)))
      return Array.from(new Set<Widget>(saved));
  } catch { /* A blocked browser store must not prevent access to the inbox. */ }
  return defaults;
}

type Context = {
  pending: number | null;
  phone: PhoneStatus | null;
  hasGoals: boolean;
  showDay: () => void;
};

type Suggestion = { icon: LucideIcon; title: string; detail: string; action: string; run: () => void };

function Suggestions({ items }: { items: Suggestion[] }) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  return <section className={"home-ideas " + (expanded ? "open" : "stacked")} aria-label={t("Suggestions")}>
    <button className="ideas-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span>{t("Suggestions for you")} · {items.length}</span><ChevronDown size={18}/>
    </button>
    {(expanded ? items : items.slice(0, 1)).map(({ icon: Icon, title, detail, action, run }) =>
      <article key={title}>
        {expanded ? <>
          <h3><span><Icon size={22}/></span>{title}</h3>
          <p>{detail}</p>
          <button type="button" onClick={run}>{action}<ArrowUpRight size={17}/></button>
        </> : <button className="ideas-preview" type="button" aria-expanded={false} onClick={() => setExpanded(true)}>
          <span><Icon size={21}/></span><div><b>{title}</b><small>{detail}</small></div>
        </button>}
      </article>)}
  </section>;
}

export function HomeWidgets({ pending, phone, hasGoals, showDay, inbox, budget, tiles }: Context & {
  inbox: ReactNode; budget?: ReactNode; tiles: Record<Existing, ReactNode>;
}) {
  const { t } = useLanguage();
  const [, navigate] = useLocation();
  const [layout, setLayout] = useState(loadLayout);
  const [editing, setEditing] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [active, open] = useState<Feed>();
  const reports = useHomeReports(!!active || layout.includes("revenue") || layout.includes("campaigns"));
  const ideas: Suggestion[] = [];
  if (pending) ideas.push({ icon: Inbox, title: t("Review your inbox"),
    detail: pending === 1 ? t("One item is waiting for you.") : t("{count} items are waiting for you.", { count: pending }),
    action: t("View inbox"), run: () => navigate("/approvals") });
  if (phone && (phone.neu || phone.rueckrufe)) ideas.push({ icon: Phone, title: t("Plan your callbacks"),
    detail: t("{newCount} new inquiries · {calls} scheduled callbacks", { newCount: phone.neu, calls: phone.rueckrufe }),
    action: t("Open phone inquiries"), run: () => navigate("/telefonanfragen") });
  if (!reports.failed && layout.includes("campaigns")) {
    const campaigns = reports.sources?.campaigns?.snapshot?.campaigns;
    const count = campaigns?.filter(item => item.cents > 0 && !item.conversions).length;
    if (count) ideas.push({ icon: ChartNoAxesCombined, title: t("Check spend without conversions"),
      detail: count === 1 ? t("One campaign has spend but no recorded conversions. Check tracking first.") : t("Campaigns with spend and no recorded conversions: {count}. Check tracking before changing budgets.", { count }),
      action: t("Review campaigns"), run: () => open("campaigns") });
  }
  if (!reports.failed && layout.includes("revenue") && reports.sources?.revenue?.snapshot) {
    const days = reports.sources.revenue.snapshot.daily;
    if (days.length > 1 && days.at(-1)!.cents < days.at(-2)!.cents) ideas.push({ icon: Coins,
      title: t("Compare your last two reported days"),
      detail: t("Reported revenue decreased. Check whether the latest day is complete."),
      action: t("Review revenue"), run: () => open("revenue") });
  }
  ideas.push({ icon: CalendarClock, title: t("Get a head start on your day"),
    detail: t("See callbacks, approvals and scheduled work together without a model call."),
    action: t("Open daily brief"), run: showDay });
  if (hasGoals) ideas.push({ icon: Target, title: t("Choose your next priority"),
    detail: t("Check progress on your active goals before adding more work."),
    action: t("All goals"), run: () => navigate("/goals") });
  if (ideas.length === 1) ideas.push({ icon: SlidersHorizontal, title: t("Make this dashboard yours"),
    detail: t("Pick the widgets you want to see and put them in order."),
    action: t("Customize home"), run: () => setEditing(true) });

  function save(next: Widget[]) {
    setLayout(next);
    try { localStorage.setItem(layoutKey, JSON.stringify(next)); setStorageError(false); }
    catch { setStorageError(true); }
  }
  function move(index: number, delta: number) {
    const next = [...layout];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    save(next);
  }
  return <>
    <motion.div className="cockpit-raster home-shortcuts personal-grid" initial="zu" animate="auf">
      {inbox}
      {budget}
      {layout.map(key => <Fragment key={key}>{key === "suggestions" ? <Suggestions items={ideas}/> :
        key === "revenue" || key === "campaigns" ? <ReportTile feed={key} reports={reports} open={() => open(key)}/> :
        tiles[key]}</Fragment>)}
    </motion.div>
    <div className="home-controls">
      <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>
        <SlidersHorizontal size={17}/>{editing ? t("Done") : t("Customize widgets")}
      </button>
    </div>
    {editing && <section className="home-editor kachel" aria-label={t("Customize widgets")}>
      <p>{t("Saved on this device. The inbox and emergency stop stay visible.")}</p>
      {layout.map((key, index) => {
        const name = t(titles[key]);
        return <div key={key}><span>{name}</span>
          <button disabled={!index} aria-label={t("Move {name} up", { name })} onClick={() => move(index, -1)}><ArrowUp size={18}/></button>
          <button disabled={index === layout.length - 1} aria-label={t("Move {name} down", { name })} onClick={() => move(index, 1)}><ArrowDown size={18}/></button>
          <button aria-label={t("Hide {name}", { name })} onClick={() => save(layout.filter(k => k !== key))}><X size={18}/></button>
        </div>;
      })}
      <p>{t("Hiding a widget keeps its data and automatic updates.")}</p>
      <footer>
        {all.filter(key => !layout.includes(key)).map(key =>
          <button key={key} type="button" onClick={() => save([key, ...layout])}><Plus size={16}/>{t(titles[key])}</button>)}
        <button type="button" onClick={() => save(defaults)}>{t("Reset layout")}</button>
        <button className="home-primary" onClick={() => setEditing(false)}>{t("Done")}</button>
      </footer>
    </section>}
    {storageError && <p role="alert">{t("This browser could not save your layout.")}</p>}
    {active && <ReportDialog feed={active} reports={reports} close={() => open(undefined)}/>}
  </>;
}
