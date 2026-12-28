// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Boxes,
  Check,
  ChevronRight,
  Film,
  Globe,
  FolderOpen,
  Mail,
  Megaphone,
  Plug,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  X,
} from "lucide-react";
import {
  ProviderSetup,
  ManageSetup,
  correctSite,
  needsSetup,
  type Setup,
} from "@/components/provider-setup";
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Page } from "@/components/page";
import "./plugins.css";

const categories = [
  "All plugins",
  "My plugins",
  "Studio",
  "Workspace apps",
  "Advertising",
] as const;
const catalog = [
  {
    id: "higgsfield",
    title: "Higgsfield",
    icon: Film,
    category: "Studio",
    text: "Create images and videos in Studio",
    permission:
      "Studio sends the prompt, selected model and optional references when you start a render. Generation may cost credits.",
  },
  {
    id: "gmail",
    title: "Gmail",
    icon: Mail,
    category: "Workspace apps",
    text: "Preview your latest inbox messages",
    permission:
      "Read message metadata. Shows sender and subject for up to six messages. No bodies, attachments or sending.",
  },
  {
    id: "drive",
    title: "Google Drive",
    icon: FolderOpen,
    category: "Workspace apps",
    text: "Find recently edited files",
    permission:
      "Read file metadata. Lists up to twelve names and modification dates. No file contents or write access.",
  },
  {
    id: "google-ads",
    title: "Google Ads",
    icon: Megaphone,
    category: "Advertising",
    text: "Review search campaigns and daily spend",
    permission:
      "Google grants the broad Ads scope. Lukas limits changes to the enabled controls and the selected customer account.",
  },
  {
    id: "meta-ads",
    title: "Meta Ads",
    icon: Boxes,
    category: "Advertising",
    text: "Monitor Facebook and Instagram campaigns",
    permission:
      "Use a token with ads_read for reporting. Only grant ads_management if you intend to change campaigns.",
  },
] as const;
type Entry = (typeof catalog)[number];
type Connection = {
  id: string;
  ready: boolean;
  connected: boolean;
  revision: number;
  lastRead: string | null;
  pending: string | null;
  rule: {
    name: string;
    cents: number;
    currency: string;
    checked: string | null;
    failed: boolean | null;
  } | null;
};
type Listing = {
  name: string;
  title: string;
  description: string;
  domain: string;
  url: string;
  version: string;
  type: string;
};
type Remote = {
  name: string;
  url: string;
  id: number;
  status: string;
  enabled: boolean;
};
type Status = {
  setup?: Setup;
  registry: boolean;
  servers: Remote[];
  plugins: Connection[];
  vault: boolean;
  studioTools: string[];
  studioEnv: boolean;
  writes: boolean;
  watching: boolean;
  cap: { currency: string; cents: number } | null;
  actions: {
    id: string;
    provider: string;
    campaign: string;
    account: string;
    operation: Operation;
    outcome: string;
    created_at: string;
    detail: { name: string; automatic: boolean };
  }[];
};
type Campaign = {
  id: string;
  name: string;
  status: "active" | "paused" | "other";
  currency: string;
  clicks: number;
  spend: number | null;
  budget: number | null;
};
type Data = {
  items?: { title: string; subtitle: string; href: string }[];
  campaigns?: Campaign[];
  account?: string;
  revision: number;
};
type Operation = "pause" | "resume" | "watch" | "budget";
const operations = {
  pause: "Pause campaign",
  resume: "Resume campaign",
  watch: "Set automatic pause",
  budget: "Set daily budget",
};
type Review = {
  nonce: string;
  operation: Operation;
  name: string;
  account: string;
  id: string;
  budget: number | null;
  cents: number | null;
  currency: string;
  previous: Campaign["status"];
};
const base = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/plugins";

async function api(path = "", body?: unknown) {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(
    path === "register"
      ? import.meta.env.BASE_URL + "api/lukas/mcp"
      : base + path,
    {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}

function PluginPanel({
  entry,
  status,
  close,
  reload,
}: {
  entry: Entry;
  status: Status;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, working] = useState(false);
  const [data, setData] = useState<Data>();
  const [error, setError] = useState(false);
  const [message, setMessage] = useState("");
  const [review, setReview] = useState<Review>();
  const [selected, select] = useState<Campaign>();
  const [amount, price] = useState("");
  const { id, title, permission, icon: Icon } = entry;
  const connection = status.plugins.find((p) => p.id === id)!;
  const ads = entry.category === "Advertising";
  const studio = id === "higgsfield";
  const google = id !== "meta-ads" && !studio;
  const https =
    location.protocol === "https:" ||
    ["localhost", "127.0.0.1"].includes(location.hostname);
  const setup = status.setup;
  const siteMismatch =
    !!setup && !studio && (google || !connection.ready) && !correctSite(setup);
  async function saveSetup(target: string, body: Record<string, unknown>) {
    if (busy) throw Error("Busy");
    working(true);
    setError(false);
    setMessage("");
    try {
      await api("/setup/" + target, body);
      await reload();
      setMessage(
        t(
          body.remove
            ? "App settings removed."
            : "Saved. Choose a service to authorize access.",
        ),
      );
    } finally {
      working(false);
    }
  }
  const money = (cents: number | null, currency: string) =>
    cents === null
      ? "—"
      : (cents / 100).toLocaleString(locale, { style: "currency", currency });
  const state = (value: Campaign["status"]) =>
    t(
      value === "active"
        ? "Running"
        : value === "paused"
          ? "Paused"
          : "Other status",
    );
  const slot = status.cap;
  const currentRule = connection.rule;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function run(action: string, body: unknown = {}) {
    if (busy) return;
    working(true);
    setError(false);
    setMessage("");
    try {
      const result = await api("/" + id + "/" + action, body);
      if (action === "connect" && google) {
        const url = new URL(result.url);
        if (
          url.origin !== "https://accounts.google.com" ||
          url.pathname !== "/o/oauth2/v2/auth"
        )
          throw Error();
        location.assign(url.href);
        return;
      }
      if (action === "review") {
        setReview(result);
        return;
      }
      setReview(undefined);
      select(undefined);
      price("");
      setData(action === "read" ? result : undefined);
      if (action === "connect")
        setMessage(t("Access saved. No provider request has been made."));
      if (action === "confirm")
        setMessage(
          t(
            result.outcome === "verified"
              ? "Change verified with the provider."
              : result.outcome === "armed"
                ? "Automatic pause enabled."
                : "Outcome unknown. Check the provider before doing anything else.",
          ),
        );
      await reload();
    } catch {
      setError(true);
      setReview(undefined);
      setData(undefined);
      select(undefined);
      await reload();
    } finally {
      working(false);
    }
  }
  const [refresh, autoRefresh] = useState(false);
  useEffect(() => {
    if (!ads || !refresh || !data || busy || selected || review) return;
    const timer = setInterval(() => {
      if (!document.hidden) void run("read");
    }, 60000);
    return () => clearInterval(timer);
  }, [ads, refresh, data, busy, selected, review]);
  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    form.reset();
    void run("connect", values);
  }
  function prepare(operation: Operation) {
    if (!selected || !data) return;
    const cents =
      operation === "budget" || operation === "watch"
        ? Math.round(Number(amount.replace(",", ".")) * 100)
        : null;
    void run("review", {
      revision: data.revision,
      plan: { id: selected.id, operation, cents },
    });
  }
  const value = Number(amount.replace(",", "."));
  const valid =
    /^\d{1,7}([.,]\d{1,2})?$/.test(amount) &&
    value > 0 &&
    slot &&
    Math.round(value * 100) <= slot.cents;
  return (
    <dialog
      ref={dialog}
      className="plugin-panel"
      aria-labelledby="plugin-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <span data-brand={id}>
          <Icon size={24} />
        </span>
        <h2 id="plugin-title">{title}</h2>
        <button disabled={busy} onClick={close} aria-label={t("Close")}>
          <X size={20} />
        </button>
      </header>
      <p>{t(permission)}</p>
      {error && (
        <p role="alert">
          {t(
            "Could not verify this request. Check the connection, permissions and current provider status before trying again.",
          )}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">{t("Checking …")}</p>}
      <fieldset disabled={busy}>
        {studio && (
          <div className="plugin-box">
            <h3>{t("Studio connections")}</h3>
            <p>
              {t("API key")} ·{" "}
              {t(
                connection.connected
                  ? "Stored in vault"
                  : status.studioEnv
                    ? "Configured on server"
                    : "Not configured",
              )}
            </p>
            <p>
              MCP ·{" "}
              {status.studioTools.length
                ? status.studioTools.join(", ")
                : t("No approved generation tools")}
            </p>
            <p>
              {t(
                "Studio prefers approved Higgsfield MCP tools. The API key is used when no matching tool is available.",
              )}
            </p>
            <Link href="/studio">
              {t("Open Studio")} <ArrowUpRight size={16} />
            </Link>
            <Link href="/mcp">
              {t("Manage MCP connections")} <ChevronRight size={16} />
            </Link>
          </div>
        )}
        {!connection.connected &&
          (studio && status.studioEnv ? (
            <p>{t("Manage this key in your server settings.")}</p>
          ) : !status.vault || !https || siteMismatch ? (
            <div className="plugin-box">
              {!https && <p>{t("Open this dashboard over HTTPS.")}</p>}
              {!status.vault && (
                <p>
                  {t("The operator must enable the encrypted vault first.")}{" "}
                  <code>LUKAS_TRESOR_SCHLUESSEL</code>
                </p>
              )}
              {siteMismatch && (
                <p>
                  {t(
                    "Open the dashboard at its configured HTTPS address. Check LUKAS_PUBLIC_URL if it differs.",
                  )}{" "}
                  <code>{setup?.callback}</code>
                </p>
              )}
            </div>
          ) : !connection.ready && setup ? (
            <ProviderSetup
              key={needsSetup(id, setup)}
              id={id}
              setup={setup}
              save={saveSetup}
            />
          ) : !connection.ready ? (
            <p>
              {t("Update the dashboard and server together to finish setup.")}
            </p>
          ) : (
            <form onSubmit={connect}>
              {ads && (
                <label>
                  {t("Ad account ID · digits only")}
                  <input
                    name="account"
                    required
                    inputMode="numeric"
                    pattern="[1-9][0-9]{0,23}"
                  />
                </label>
              )}
              {!google && (
                <label>
                  {t(studio ? "Higgsfield API key" : "Meta access token")}
                  <input
                    name="key"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={8192}
                  />
                </label>
              )}
              <button type="submit" className="primary">
                {t(google ? "Connect with Google" : "Save encrypted access")}
              </button>
            </form>
          ))}
        {connection.connected && (
          <>
            {!studio && (
              <button className="primary" onClick={() => run("read")}>
                <RefreshCw size={17} />
                {t(ads ? "Load campaigns" : "Show recent items")}
              </button>
            )}
            {connection.lastRead && (
              <small>
                {t("Last successful read")} ·{" "}
                {new Date(connection.lastRead).toLocaleString(locale)}
              </small>
            )}
            {data?.items?.map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                <div>
                  <b>{item.title}</b>
                  <small>{item.subtitle}</small>
                </div>
                <ArrowUpRight size={16} />
              </a>
            ))}
            {data?.items?.length === 0 && <p>{t("No recent items")}</p>}
            {ads && (
              <>
                <div className="plugin-box">
                  <h3>
                    {t(
                      status.writes
                        ? "Changes require confirmation"
                        : "Read-only reporting",
                    )}
                  </h3>
                  {slot && status.writes && (
                    <p>
                      {t("Maximum daily budget setting")} ·{" "}
                      {money(slot.cents, slot.currency)}
                    </p>
                  )}
                  {currentRule && (
                    <>
                      <strong>
                        {currentRule.name} ·{" "}
                        {money(currentRule.cents, currentRule.currency)}
                      </strong>
                      <p>
                        {t(
                          "One-time automatic pause. Reporting lag can cause overspend. This is not a spending guarantee.",
                        )}
                      </p>
                      <small>
                        {currentRule.checked
                          ? new Date(currentRule.checked).toLocaleString(locale)
                          : t("No check recorded yet")}
                      </small>
                      {(!status.watching ||
                        currentRule.failed ||
                        (currentRule.checked &&
                          Date.now() - Date.parse(currentRule.checked) >
                            600000)) && (
                        <p role="alert">
                          {t("Monitoring unavailable. Check your ad account.")}
                        </p>
                      )}
                      <button
                        onClick={() =>
                          run("unwatch", { revision: connection.revision })
                        }
                      >
                        {t("Remove automatic pause")}
                      </button>
                    </>
                  )}
                  {connection.pending && (
                    <>
                      <p role="alert">
                        {t(
                          "Outcome unknown. Check the provider before doing anything else.",
                        )}
                      </p>
                      <button
                        onClick={() =>
                          window.confirm(
                            t(
                              "Have you checked the actual outcome directly with the provider?",
                            ),
                          ) &&
                          run("acknowledge", {
                            event: connection.pending,
                            checked: true,
                          })
                        }
                      >
                        {t("Acknowledge after checking · wait two minutes")}
                      </button>
                    </>
                  )}
                </div>
                {data?.campaigns && (
                  <>
                    <label className="plugin-refresh">
                      <input
                        type="checkbox"
                        checked={refresh}
                        onChange={(e) => autoRefresh(e.target.checked)}
                      />
                      {t("Refresh every minute while viewing this list")}
                    </label>
                    <h3>
                      {t("Today · up to 25 campaigns")} · {data.account}
                    </h3>
                    {data.campaigns.length === 0 && (
                      <p>{t("No campaign data returned")}</p>
                    )}
                    {data.campaigns.map((c) => (
                      <section className="plugin-box" key={c.id}>
                        <b>{c.name}</b>
                        <small>
                          {state(c.status)} · {c.id}
                        </small>
                        <p>
                          {money(c.spend, c.currency)} ·{" "}
                          {t("{count} clicks", { count: c.clicks })}
                        </p>
                        <p>
                          {t("Daily budget")} · {money(c.budget, c.currency)}
                        </p>
                        {c.status === "active" &&
                          c.spend !== null &&
                          c.spend > 0 &&
                          c.clicks === 0 && (
                            <p>
                              {t(
                                "Spend with no reported clicks. Check tracking and the campaign objective.",
                              )}
                            </p>
                          )}
                        {status.writes &&
                          c.status !== "other" &&
                          !connection.pending &&
                          !currentRule &&
                          !review && (
                            <button
                              onClick={() => {
                                select(c);
                                price("");
                              }}
                            >
                              {t("Review options")}
                            </button>
                          )}
                        {selected?.id === c.id && !review && (
                          <>
                            <button onClick={() => select(undefined)}>
                              {t("Cancel")}
                            </button>
                            {c.status === "active" && (
                              <button onClick={() => prepare("pause")}>
                                {t("Pause campaign")}
                              </button>
                            )}
                            {slot && c.currency === slot.currency && (
                              <>
                                {c.status === "paused" &&
                                  c.budget &&
                                  c.budget <= slot.cents && (
                                    <button onClick={() => prepare("resume")}>
                                      {t("Resume campaign")}
                                    </button>
                                  )}
                                <label>
                                  {t("Amount")} · {c.currency}
                                  <input
                                    inputMode="decimal"
                                    value={amount}
                                    onChange={(e) => price(e.target.value)}
                                  />
                                </label>
                                {c.budget !== null && (
                                  <button
                                    disabled={!valid}
                                    onClick={() => prepare("budget")}
                                  >
                                    {t("Set daily budget")}
                                  </button>
                                )}
                                {status.watching && c.status === "active" && (
                                  <button
                                    disabled={!valid}
                                    onClick={() => prepare("watch")}
                                  >
                                    {t("Set automatic pause")}
                                  </button>
                                )}
                              </>
                            )}
                          </>
                        )}
                        {review?.id === c.id && (
                          <div className="plugin-confirm">
                            <h3>{t(operations[review.operation])}</h3>
                            <p>
                              {title} · {review.account} · {review.name} (
                              {review.id})
                            </p>
                            <p>
                              {state(review.previous)} · {t("Daily budget")}{" "}
                              {money(review.budget, review.currency)}
                            </p>
                            {review.cents !== null && (
                              <strong>
                                {t(
                                  review.operation === "watch"
                                    ? "Pause when today’s spend reaches"
                                    : "New daily budget",
                                )}{" "}
                                {money(review.cents, review.currency)}
                              </strong>
                            )}
                            <p>
                              {t(
                                review.operation === "watch"
                                  ? "One-time automatic pause. Reporting lag can cause overspend. This is not a spending guarantee."
                                  : "This changes a live ad account and may incur costs.",
                              )}
                            </p>
                            <button
                              className="primary"
                              onClick={() =>
                                run("confirm", { nonce: review.nonce })
                              }
                            >
                              {t("Confirm this change")}
                            </button>
                            <button onClick={() => setReview(undefined)}>
                              {t("Cancel")}
                            </button>
                          </div>
                        )}
                      </section>
                    ))}
                  </>
                )}
              </>
            )}
            <p>
              {t(
                "Disconnecting deletes this saved login locally. Revoke provider access separately.",
              )}
            </p>
            <button
              disabled={!!connection.pending}
              onClick={() =>
                window.confirm(
                  t("Disconnect this plugin and remove any automatic pause?"),
                ) && run("disconnect", { revision: connection.revision })
              }
            >
              {t("Disconnect plugin")}
            </button>
          </>
        )}
        {ads &&
          status.actions
            .filter((a) => a.provider === id)
            .map((a) => (
              <small key={a.id}>
                {new Date(a.created_at).toLocaleString(locale)} · {a.account} ·{" "}
                {a.detail.name} · {t(operations[a.operation])} ·{" "}
                {t(
                  a.outcome === "verified"
                    ? "Verified change"
                    : a.outcome === "acknowledged"
                      ? "Acknowledged manually"
                      : "Unknown outcome",
                )}
              </small>
            ))}
        {setup && !studio && status.vault && (
          <ManageSetup id={id} setup={setup} save={saveSetup} />
        )}
      </fieldset>
    </dialog>
  );
}

function Directory({
  status,
  search,
  reload,
}: {
  status: Status;
  search: string;
  reload: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [results, setResults] = useState<{
    query: string;
    entries: Listing[];
    next: string | null;
  }>();
  const [busy, working] = useState(false);
  const [error, setError] = useState(false);
  const [review, select] = useState<Listing>();
  const [saved, save] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  if (!status.registry)
    return <p>{t("External catalog unavailable in this network mode.")}</p>;
  async function discover(next = false) {
    if (busy) return;
    const query = next && results ? results.query : search.trim();
    working(true);
    setError(false);
    select(undefined);
    save("");
    try {
      const data = await api("/registry", {
        search: query,
        cursor: next ? results?.next : undefined,
      });
      setResults({ query, entries: data.entries, next: data.next });
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      setError(true);
    } finally {
      working(false);
    }
  }
  async function add(entry: Listing) {
    if (busy) return;
    working(true);
    setError(false);
    try {
      const { name, url, version } = entry;
      await api("register", { registry: { name, url, version } });
      select(undefined);
      save(url);
      await reload();
    } catch {
      setError(true);
      select(undefined);
    } finally {
      working(false);
    }
  }
  return (
    <section className="registry">
      <h3>
        <Boxes size={22} /> {t("Explore the MCP Registry")}
      </h3>
      <p>
        {t(
          "Search terms go to the public registry only when you tap below. Leave the field empty to browse.",
        )}
      </p>
      <button
        className="registry-go"
        disabled={busy}
        onClick={() => discover()}
      >
        <Search size={16} />
        {t(
          search.trim()
            ? "Search the registry"
            : "Browse all compatible plugins",
        )}
      </button>
      <details>
        <summary>{t("What is verified?")}</summary>
        <p>
          {t(
            "The registry checks publisher namespaces. Lukas requires a matching HTTPS domain and an active latest release. This does not certify safety or brand affiliation.",
          )}
        </p>
        <p>
          {t(
            "Remote MCP only. No package installs, custom headers, URL templates or sign-in on another origin. Some services may not connect.",
          )}
        </p>
      </details>
      {busy && <p role="status">{t("Checking …")}</p>}
      {error && (
        <p role="alert">
          {t(
            "Could not verify the listing. Refresh the search or check your connections.",
          )}
        </p>
      )}
      {results && (
        <>
          <h4 tabIndex={-1} ref={heading}>
            {t("Matching domains on this page")} · {results.entries.length}{" "}
            {results.query && " · " + results.query}
          </h4>
          <div className="plugin-grid">
            {results.entries.map((entry) => {
              const linked = status.servers.find((s) => s.url === entry.url);
              return (
                <article className="registry-item" key={entry.name + entry.url}>
                  <strong dir="auto">
                    {entry.title === entry.name.split("/")[1]
                      ? entry.title.replace(/[-_]+/g, " ")
                      : entry.title || entry.domain}
                  </strong>
                  <b dir="ltr">
                    <Globe size={15} aria-hidden="true" /> {entry.domain}
                  </b>
                  <p>{entry.description}</p>
                  {linked || saved === entry.url ? (
                    <Link href="/mcp">{t("Manage connection")} →</Link>
                  ) : review === entry ? (
                    <>
                      <small dir="ltr">
                        {entry.name} · {entry.version}
                      </small>
                      <code dir="ltr">
                        {entry.type} · {entry.url}
                      </code>
                      <p>
                        {t(
                          "Save this address with zero tools enabled. Connect and grant individual tools separately.",
                        )}
                      </p>
                      <button disabled={busy} onClick={() => add(entry)}>
                        {t("Add to my plugins")}
                      </button>
                      <button disabled={busy} onClick={() => select(undefined)}>
                        {t("Cancel")}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy} onClick={() => select(entry)}>
                      {t("Review connection")}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          {results.next && (
            <button
              className="registry-go"
              disabled={busy}
              onClick={() => discover(true)}
            >
              {t("Next registry page")} →
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              setResults(undefined);
              select(undefined);
            }}
          >
            {t("Close results")}
          </button>
        </>
      )}
    </section>
  );
}

export default function Plugins() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<Status>();
  const [failed, fail] = useState(false);
  const [search, query] = useState("");
  const [category, choose] =
    useState<(typeof categories)[number]>("All plugins");
  const params = new URLSearchParams(location.search);
  const [open, select] = useState(() =>
    catalog.find((c) => c.id === params.get("app")),
  );
  const connected = params.get("connected");
  async function reload() {
    try {
      const result: Status = await api();
      if (!catalog.every((c) => result.plugins.some((p) => p.id === c.id)))
        throw Error();
      setStatus(result);
      fail(false);
    } catch {
      fail(true);
      setStatus(undefined);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  const matches = (value: string) =>
    value.toLowerCase().includes(search.trim().toLowerCase());
  return (
    <Page icon={Store} titel={t("Plugin marketplace")} breit>
      <div className="plugin-shop">
        <div className="plugin-intro">
          <ShieldCheck size={18} />
          {t("Choose what to connect. Review access before you start.")}
        </div>
        {(connected === "0" ||
          (connected === "1" &&
            status?.plugins.some(
              (item) => item.id === params.get("app") && item.connected,
            ))) && (
          <p role="status">
            {t(
              connected === "1"
                ? "Google access saved."
                : "Google connection failed. Check the requested access.",
            )}
          </p>
        )}
        <label className="plugin-search">
          <Search size={20} />
          <input
            type="search"
            value={search}
            maxLength={80}
            aria-label={t("Search plugins")}
            placeholder={t("Search plugins")}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <div className="plugin-filter">
          {categories.map((c) => (
            <button
              key={c}
              aria-pressed={c === category}
              onClick={() => choose(c)}
            >
              {t(c)}
            </button>
          ))}
        </div>
        {failed ? (
          <button onClick={reload}>
            {t("Marketplace unavailable. Try again")}
          </button>
        ) : !status ? (
          <p role="status">{t("Checking …")}</p>
        ) : (
          <>
            {category === "All plugins" && (
              <Directory status={status} search={search} reload={reload} />
            )}
            {category === "All plugins" && (
              <h3 className="plugin-heading">{t("Built into Lukas")}</h3>
            )}
            <div className="plugin-grid">
              {catalog.map((entry) => {
                const { id, title, icon: Icon } = entry;
                const state = status.plugins.find((p) => p.id === id)!;
                const configured =
                  state.connected ||
                  (id === "higgsfield" &&
                    (status.studioEnv || status.studioTools.length > 0));
                if (
                  !(
                    category === "All plugins" ||
                    category === entry.category ||
                    (category === "My plugins" && configured)
                  ) ||
                  !matches(
                    title + " " + t(entry.text) + " " + t(entry.category),
                  )
                )
                  return null;
                const warning = !!state.pending || !!state.rule?.failed;
                const label = warning
                  ? "Check status"
                  : configured
                    ? state.lastRead
                      ? "Last successful read"
                      : "Configured"
                    : !status.vault
                      ? "Enable vault"
                      : id !== "higgsfield" &&
                          status.setup &&
                          (id !== "meta-ads" || !state.ready) &&
                          !correctSite(status.setup)
                        ? "Check dashboard address"
                        : state.ready
                          ? id === "higgsfield" || id === "meta-ads"
                            ? "Connect"
                            : "Connect with Google"
                          : status.setup &&
                              needsSetup(id, status.setup) === "google"
                            ? "Set up Google once"
                            : "Set up";
                return (
                  <button
                    key={id}
                    className="plugin-tile"
                    data-featured={id === "higgsfield"}
                    onClick={() => select(entry)}
                  >
                    <span data-brand={id}>
                      <Icon size={25} />
                    </span>
                    <span className="plugin-category">
                      {id === "higgsfield" && <Sparkles size={14} />}
                      {t(entry.category)}
                    </span>
                    <strong>{title}</strong>
                    <span>{t(entry.text)}</span>
                    <span className="plugin-foot">
                      {configured && !warning && <Check size={16} />}
                      {t(label)}
                      <ChevronRight size={17} />
                    </span>
                  </button>
                );
              })}
              {category === "My plugins" &&
                status.servers
                  ?.filter((remote) => matches(remote.name + " " + remote.url))
                  .map((remote) => (
                    <Link className="registry-item" key={remote.id} href="/mcp">
                      <strong>{remote.name}</strong>
                      <small>{new URL(remote.url).hostname}</small>
                      <span>
                        {t(
                          remote.enabled && remote.status === "connected"
                            ? "Connected"
                            : "Manage connection",
                        )}{" "}
                        →
                      </span>
                    </Link>
                  ))}
            </div>
            <p className="plugin-empty">{t("No matching plugins")}</p>
            <Link className="plugin-extra" href="/mcp">
              <Plug size={20} />
              {t("Manage MCP connections")}
              <ChevronRight size={18} />
            </Link>
            {open && (
              <PluginPanel
                key={open.id}
                entry={open}
                status={status}
                close={() => select(undefined)}
                reload={reload}
              />
            )}
          </>
        )}
      </div>
    </Page>
  );
}
