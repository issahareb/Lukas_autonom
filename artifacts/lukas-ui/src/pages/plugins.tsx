// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./plugins.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Plug, Search } from "lucide-react";
import { Link } from "wouter";
import { Page } from "@/components/page";
import { PluginDirectory } from "@/components/plugin-directory";
import { PluginIcon } from "@/components/plugin-icon";
import { PluginWindow, type PluginState } from "@/components/plugin-window";
import { useLanguage } from "@/lib/i18n";
import { pluginCatalog, type PluginGroup, type PluginInfo } from "@/lib/plugin-catalog";
import { accessOf, lukasApi, pluginApi, type PluginUse, type Service, type Status } from "@/lib/plugin-status";

type Filter = "all" | "connected" | PluginGroup;
const filters: [Filter, string][] = [
  ["all", "All"], ["connected", "Connected"], ["office", "Office and planning"], ["media", "Photo and video"], ["design", "Design"],
  ["web", "Website and marketing"], ["money", "Payments"], ["team", "Team and development"],
];
const forYou = 6;
const shown = 10;
type Data = { status: Status; services: Service[]; callback: string; use?: PluginUse };

export default function Plugins() {
  const { t, sprache } = useLanguage();
  const [params] = useState(() => new URLSearchParams(location.search));
  const [data, setData] = useState<Data>();
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>(() => filters.find(([id]) => id === params.get("group"))?.[0] ?? "all");
  const [all, showAll] = useState(false);
  const [open, setOpen] = useState(() => pluginCatalog.find(info => info.id === params.get("app")));
  const [returned, setReturned] = useState(() => params.get("connected"));

  const reload = useCallback(async () => {
    try {
      const [status, connections, use] = await Promise.all([
        pluginApi() as Promise<Status>,
        lukasApi<{ callbackUrl: string; servers: Service[] }>("/mcp"),
        // Without the ranking the page still works. It just starts in the usual order.
        lukasApi<PluginUse>("/plugin-use")
          .then(use => Array.isArray(use?.plugins) && Array.isArray(use.ready) ? use : undefined).catch(() => undefined),
      ]);
      if (!Array.isArray(status.plugins) || !Array.isArray(connections.servers)) throw Error("Answer");
      setData({ status, services: connections.servers, callback: connections.callbackUrl, use });
      setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const serviceFor = (id: string) => data?.services.find(service => service.app === id);
  const stateOf = (info: PluginInfo): PluginState => {
    if (!data) return "open";
    if (info.kind === "built-in") return data.use?.ready.includes(info.id) ? "connected" : "open";
    const saved = data.status.plugins.find(plugin => plugin.id === info.id);
    if (info.kind === "panel" && (saved?.pending || saved?.rule?.failed)) return "attention";
    if (info.kind === "panel") return saved?.connected ? "connected" : "open";
    const service = serviceFor(info.id);
    if (service?.status === "error") return "attention";
    if (service?.status === "connected") return accessOf(service) === "none" ? "attention" : "connected";
    return info.id === "higgsfield" && (saved?.connected || data.status.studioEnv || data.status.studioTools?.length > 0) ? "connected" : "open";
  };
  const nameOf = (info: PluginInfo) => info[sprache].name ?? info.name;

  // What was used or written about comes first, then what is connected, then the usual order.
  const ranked = useMemo(() => {
    const place = new Map((data?.use?.plugins ?? []).map((use, i) => [use.id, i]));
    const rest = pluginCatalog.length;
    const linked = new Set(data?.services.filter(service => service.status === "connected").map(service => service.app));
    const rank = (info: PluginInfo) => place.get(info.id) ?? (linked.has(info.id) ? rest : rest + 1);
    return [...pluginCatalog].sort((a, b) => rank(a) - rank(b));
  }, [data]);
  const reason = (info: PluginInfo) => {
    const use = data?.use?.plugins.find(item => item.id === info.id);
    if (!use) return t("Good start");
    if (use.reason === "goal") return t("Fits one of your goals");
    if (use.reason === "used") return use.count === 1 ? t("Used in one chat") : t("Used in {count} chats", { count: use.count });
    return use.count === 1 ? t("Came up in one chat") : t("Came up in {count} chats", { count: use.count });
  };

  const query = search.trim().toLowerCase();
  const matches = (info: PluginInfo) => !query || [info.name, info.de.name, info.de.text, info.en.text, ...info[sprache].can]
    .some(text => text?.toLowerCase().includes(query));
  const start = filter === "all" && !query;
  const picks = start ? ranked.slice(0, forYou) : [];
  const list = ranked.filter(info => !picks.includes(info) && matches(info) &&
    (filter === "all" || (filter === "connected" ? stateOf(info) !== "open" : info.group === filter)));
  const visible = start && !all ? list.slice(0, shown) : list;
  // Own addresses that belong to none of the services above.
  const others = (data?.services ?? []).filter(service => !service.app && (filter === "connected" || query) &&
    (!query || (service.name + " " + service.url).toLowerCase().includes(query)));

  const badge = (state: PluginState, info: PluginInfo) => state === "open"
    ? <ChevronRight size={18} className="plugin-go" aria-hidden="true" />
    : <span className="plugin-badge" data-state={state}>{state === "connected" && <Check size={14} aria-hidden="true" />}
      {t(state === "attention" ? "Needs review" : info.kind === "built-in" ? "Ready" : "Connected")}</span>;
  const back = pluginCatalog.find(info => info.id === params.get("app"));
  const worked = returned === "1" && back && (stateOf(back) !== "open" ||
    data?.status.plugins.some(plugin => plugin.id === back.id && plugin.connected));

  return (
    <Page titel={t("Plugins")} unterzeile={t("Connect Lukas with the services you already use.")} breit>
      <div className="plugins">
        {data && back && (returned === "0" || worked) && (
          <p role="status" className="plugin-return" data-ok={returned === "1"}>
            <span>{t(returned === "1" ? "{name} is connected." : "The connection to {name} did not work. Nothing was granted.", { name: nameOf(back) })}</span>
            <button type="button" onClick={() => setReturned(null)}>{t("Close")}</button>
          </p>
        )}
        <label className="plugin-search">
          <Search size={19} aria-hidden="true" />
          <input type="search" value={search} maxLength={80} aria-label={t("Search plugins")} placeholder={t("Search plugins")}
            onChange={event => setSearch(event.target.value)} />
        </label>
        <div className="plugin-filter" role="group" aria-label={t("Filter plugins")}>
          {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{t(label)}</button>)}
        </div>

        {failed ? <div className="plugin-empty" role="alert"><p>{t("The plugins could not be loaded.")}</p><button type="button" onClick={() => void reload()}>{t("Try again")}</button></div>
          : !data ? <div className="plugin-list" role="status" aria-label={t("Loading …")}>{Array.from({ length: 6 }, (_, i) => <span key={i} className="plugin-wait" />)}</div>
            : <>
              {picks.length > 0 && (
                <section aria-labelledby="plugins-for-you">
                  <h2 id="plugins-for-you">{t("For you")}</h2>
                  <div className="plugin-picks">
                    {picks.map(info => (
                      <button key={info.id} type="button" className="plugin-pick" onClick={() => setOpen(info)}>
                        <span className="plugin-pick-top"><PluginIcon id={info.id} name={nameOf(info)} />{badge(stateOf(info), info)}</span>
                        <strong>{nameOf(info)}</strong>
                        <span>{info[sprache].text}</span>
                        <small>{reason(info)}</small>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <section aria-label={t(start ? "More plugins" : "Matching plugins")}>
                {start && <h2>{t("More plugins")}</h2>}
                <div className="plugin-list">
                  {visible.map(info => (
                    <button key={info.id} type="button" className="plugin-row" onClick={() => setOpen(info)}>
                      <PluginIcon id={info.id} name={nameOf(info)} />
                      <span><strong>{nameOf(info)}</strong><small>{info[sprache].text}</small></span>
                      {badge(stateOf(info), info)}
                    </button>
                  ))}
                  {others.map(service => (
                    <Link key={service.id} href="/mcp" className="plugin-row">
                      <span className="plugin-icon" data-own="true" aria-hidden="true"><Plug /></span>
                      <span><strong>{service.name}</strong><small>{t("Own connection")}</small></span>
                      {service.status === "connected" && service.enabled
                        ? <span className="plugin-badge" data-state="connected"><Check size={14} aria-hidden="true" />{t("Connected")}</span>
                        : <ChevronRight size={18} className="plugin-go" aria-hidden="true" />}
                    </Link>
                  ))}
                </div>
                {!visible.length && !others.length && <p className="plugin-empty">{t(filter === "connected" && !query ? "Nothing connected yet. Pick a plugin and sign in there." : "No matching plugin. The public directory below may have it.")}</p>}
                {visible.length < list.length && <button type="button" className="plugin-all" onClick={() => showAll(true)}>{t("Show all {count} plugins", { count: pluginCatalog.length })}</button>}
              </section>
              <details className="plugin-directory" key={query && !list.length ? "open" : "closed"} open={Boolean(query) && !list.length}>
                <summary>{t("Service not listed?")}</summary>
                <PluginDirectory status={data.status} search={search} reload={reload} />
                <Link href="/mcp" className="plugin-link">{t("Add your own address")}<ChevronRight size={16} aria-hidden="true" /></Link>
              </details>
              {open && <PluginWindow key={open.id} info={open} name={nameOf(open)} state={stateOf(open)} service={serviceFor(open.id)} status={data.status}
                ready={Boolean(data.use?.ready.includes(open.id))} callback={data.callback} close={() => setOpen(undefined)} reload={reload} />}
            </>}
      </div>
    </Page>
  );
}
