// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Plug, RefreshCw, Plus, Trash2, ExternalLink, ChevronDown, ChevronRight, Search, CircleCheck, Wrench, AlertCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Seite as Page, Leer, Laedt as Loading, Fehler as ErrorValue } from "@/components/page";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type McpTool = { name: string; description?: string };

type McpServer = {
  id: number;
  slug: string;
  name: string;
  url: string;
  status: "new" | "awaiting_auth" | "connected" | "error";
  lastError: string | null;
  tools: McpTool[];
  toolsUpdatedAt: string | null;
  selectedTools: string[];
  permittedTools?: string[];
  accessRevision?: string;
  riskTier: "R1" | "R2" | "R3";
  enabled: boolean;
  authorized: boolean;
};

const STATUS: Record<McpServer["status"], { label: string; cls: string }> = {
  new: { label: "Nicht verbunden", cls: "bg-secondary text-muted-foreground" },
  awaiting_auth: { label: "Anmeldung nötig", cls: "bg-[var(--warn-soft)] text-[color:var(--warn)]" },
  connected: { label: "Verbunden", cls: "bg-[var(--ok-soft)] text-[color:var(--ok)]" },
  error: { label: "Fehler", cls: "bg-[var(--bad-soft)] text-[color:var(--bad)]" },
};

const RISK_HINT: Record<McpServer["riskTier"], string> = {
  R1: "Läuft ohne Rückfrage — nur für Server, denen du wirklich vertraust.",
  R2: "Jeder Aufruf braucht deine Freigabe unter „Freigaben“.",
  R3: "Wie R2, für besonders heikle Server.",
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}/api/lukas/mcp${path}`, {
    ...init,
    headers: { ...authHeaders(), "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.status === 204 ? null : res.json();
}

function ServerCard({ server, onChange }: { server: McpServer; onChange: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(false);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/${server.id}/connect`, { method: "POST" });
      if (r.status === "authorize" && r.authorizationUrl) {
        // Registration with the provider happens in the browser – after that it comes back via the
        // callback and the page shows the new status.
        window.location.href = r.authorizationUrl;
        return;
      }
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const permitted = server.permittedTools ?? [];
  const canEdit = Boolean(server.accessRevision && Array.isArray(server.permittedTools));
  const favorites = server.selectedTools.filter(name => server.tools.some(tool => tool.name === name));
  const toggleFavorite = (name:string) => {
    const next = favorites.includes(name) ? favorites.filter(n => n !== name) : [...favorites, name];
    return patch({selectedTools:next});
  };
  const saveAccess = (tools:string[]) => {
    if (!canEdit) return;
    return patch({access:{version:1, tools, revision:server.accessRevision!}});
  };
  const patch = async (values: Partial<Pick<McpServer, "riskTier" | "enabled" | "selectedTools">> &
    { access?: {version:1; tools:string[]; revision:string} }) => {
    setError(null);
    setBusy(true);
    try {
      await api(`/${server.id}`, { method: "PATCH", body: JSON.stringify(values) });
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("Remove “{v1}”? This will also remove your sign-in.", { v1: server.name }))) return;
    setBusy(true);
    try {
      await api(`/${server.id}`, { method: "DELETE" });
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
      setBusy(false);
    }
  };

  const s = STATUS[server.status];

  return (
    <div className="connection-card card-soft rise space-y-3 rounded-3xl p-5" data-status={server.status} data-testid={`mcp-${server.id}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <span className="connection-avatar" aria-hidden="true">{server.name.slice(0, 1).toLocaleUpperCase("de")}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium">{server.name}</span>
            <span className={`text-[11px] px-1.5 py-0.5 rounded ${s.cls}`}>{t(s.label)}</span>
            {!server.enabled && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                {t("OFF")}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1 break-all">{server.url}</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button size="sm" disabled={busy} onClick={connect} className="gap-1.5">
            <ExternalLink className="w-4 h-4" />
            {server.authorized ? t("Reconnect") : t("Connect")}
          </Button>
          <Button size="sm" variant="outline" aria-label={t("Remove {v1}", { v1: server.name })} disabled={busy} onClick={remove}>
            <Trash2 className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {server.lastError && server.status === "error" && (
        <pre className="rounded-2xl bg-destructive/10 p-3 text-xs break-words whitespace-pre-wrap text-[color:var(--bad)]">
          {server.lastError}
        </pre>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}

      {server.tools.length > 0 && (
        <div>
          <button
            type="button" aria-expanded={showTools}
            onClick={() => setShowTools((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            {showTools ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            {t("{v1} of {v2} tools permitted", {v1:permitted.length, v2:server.tools.length})}
          </button>
          {!canEdit && <p className="mt-1 text-xs">{t("Refresh to edit permissions.")}</p>}
          {canEdit && permitted.length === 0 && (
            <p className="mt-1 text-xs">{t("No access yet. Review the tools and allow the ones you need.")}</p>
          )}
          {canEdit && showTools && (
            <>
              <p className="my-2 text-xs text-muted-foreground">
                {t("Only permitted tools can be used. Favorites appear first in search. Purchase adapters also require both order tools as favorites.")}
              </p>
              {permitted.length > 0 && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => saveAccess([])}>
                  {t("Revoke all tool permissions")}
                </Button>
              )}
              {favorites.length >= 60 && <p className="mt-1 text-xs">{t("Prefer up to 60 tools.")}</p>}
              <ul className="connection-tools mt-2 space-y-2">
                {server.tools.map(tool => {
                  const allowed = permitted.includes(tool.name);
                  const favorite = favorites.includes(tool.name);
                  return (
                    <li key={tool.name} className="rounded-xl bg-muted/60 px-3 py-2 text-xs">
                      <span className="break-all font-mono font-medium">{tool.name}</span>
                      {tool.description && <p className="text-muted-foreground mt-1 break-words">{tool.description}</p>}
                      <div className="mt-1 flex flex-wrap gap-x-4">
                        <label className="flex items-center min-h-11 gap-2">
                          <input type="checkbox" className="size-4" checked={allowed} disabled={busy}
                            aria-label={t("Allow access to {v1}",{v1:tool.name})}
                            onChange={() => saveAccess(allowed ? permitted.filter(n => n !== tool.name) : [...permitted,tool.name])} />
                          {t("Allow access")}
                        </label>
                        <label className="flex items-center min-h-11 gap-2">
                          <input type="checkbox" className="size-4" checked={favorite}
                            disabled={busy || (!favorite && (!allowed || favorites.length >= 60))}
                            aria-label={t("Prefer {v1}",{v1:tool.name})} onChange={() => toggleFavorite(tool.name)} />
                          {t("Prefer in search")}
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      <details className="connection-settings"><summary>{t("Access and settings")}</summary>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <label className="text-xs text-muted-foreground">
          {t("Approval")}{" "}
          <select
            value={server.riskTier}
            disabled={busy}
            onChange={(e) => patch({ riskTier: e.target.value as McpServer["riskTier"] })}
            className="ml-1 rounded-lg bg-muted/60 px-2 py-1 text-xs outline-none"
          >
            <option value="R1">{t("R1 — no confirmation")}</option>
            <option value="R2">{t("R2 — approval required")}</option>
            <option value="R3">{t("R3 — approval required")}</option>
          </select>
        </label>
        <label className="text-xs text-muted-foreground flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={server.enabled}
            disabled={busy}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {t("active")}
        </label>
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">{t(RISK_HINT[server.riskTier])}</p>
      </details>
    </div>
  );
}

export default function Mcp() {
  const t = useT();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [callback, setCallback] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"alle" | "aktiv" | "pruefen">("alle");

  const load = useCallback(async () => {
    try {
      const data = await api("");
      /*
       * Checked instead of blindly taken over. `data.servers` was unchecked; came back something
       * different than expected — a 200-page error object, the HTML page of a proxy — threw
       * `servers.length' further down, and React tore the WHOLE page with it: black screen instead
       * of an empty list. When you look through the pages, that's exactly what happened.
       */
      setServers(Array.isArray(data?.servers) ? data.servers : []);
      setCallback(typeof data?.callbackUrl === "string" ? data.callbackUrl : "");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const add = async () => {
    if (!name.trim() || !url.trim()) return;
    setAdding(true);
    setError(null);
    try {
      await api("", { method: "POST", body: JSON.stringify({ name: name.trim(), url: url.trim() }) });
      setName("");
      setUrl("");
      setOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setAdding(false);
    }
  };

  const connected = servers.filter(s => s.status === "connected" && s.enabled);
  const needsAttention = servers.filter(s => s.status === "error" || s.status === "awaiting_auth");
  const visible = servers.filter(s => `${s.name} ${s.url}`.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")) && (filter === "alle" || (filter === "aktiv" ? s.status === "connected" && s.enabled : s.status === "error" || s.status === "awaiting_auth")));

  return (
    <Page
      breit
      icon={Plug}
      titel={t("Connections")}
      unterzeile={t("Choose which services and tools Lukas can use.")}
      aktionen={<>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Refresh")}
        </button>
        <Button onClick={() => setOpen(true)} className="gap-2"><Plus size={16} /> {t("Add connection")}</Button>
      </>}
    >
      <div className="space-y-5">
        <div className="workspace-stats" aria-label={t("Connection overview")}>
          <div className="workspace-stat"><CircleCheck /><div><strong>{(loading || error) && !servers.length ? "–" : connected.length}</strong><span>{t("Active services")}</span></div></div>
          <div className="workspace-stat"><Wrench /><div><strong>{(loading || error) && !servers.length ? "–" : connected.reduce((sum, server) => sum + (server.permittedTools?.length ?? 0), 0)}</strong><span>{t("Active tools")}</span></div></div>
          <div className="workspace-stat"><AlertCircle /><div><strong>{(loading || error) && !servers.length ? "–" : needsAttention.length}</strong><span>{t("Needs review")}</span></div></div>
        </div>
        <div className="workspace-filters" aria-label={t("Filter connections")}>
          {([{ key: "alle", label: t("All services") }, { key: "aktiv", label: t("Active") }, { key: "pruefen", label: t("Review") }] as const).map(f => <button type="button" key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}
          <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Search connections")} placeholder={t("Search services")} value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-2xl">
            <DialogHeader><DialogTitle>{t("Add connection")}</DialogTitle><DialogDescription>{t("Connect a service using its MCP address.")}</DialogDescription></DialogHeader>
        <div className="card-soft space-y-3 rounded-3xl p-5">

          <div className="flex flex-col gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("Name, e.g. Calendar")}
              aria-label={t("Server name")}
              className="h-11 min-w-0 w-full flex-1 rounded-full bg-muted/60 px-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
              data-testid="input-mcp-name"
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…/mcp"
              aria-label={t("Server address")}
              className="h-11 min-w-0 w-full flex-[2] rounded-full bg-muted/60 px-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
              data-testid="input-mcp-url"
            />
            <button
              type="button"
              onClick={add}
              disabled={adding || !name.trim() || !url.trim()}
              className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
            >
              <Plus className="h-4 w-4" /> {t("Create")}
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t("Create the service and select “Connect”. Sign in with the provider if prompted, then return here.")}
          </p>
          {callback && (
            <p className="text-[11px] break-all text-muted-foreground">
              {t("If the provider asks for a redirect URL, use")}{" "}
              <span className="font-mono">{callback}</span>
            </p>
          )}
        </div>

            {error && <ErrorValue text={error} />}
          </DialogContent>
        </Dialog>

        {error && <ErrorValue text={error} />}
        {loading && servers.length === 0 && <Loading />}

        {!loading && !error && servers.length === 0 && (
          <Leer
            icon={Plug}
            titel={t("Start connecting services")}
            hinweis={t("MCP lets Lukas use tools from other services, such as a calendar or file storage.")}
          />
        )}

        {!loading && !error && servers.length > 0 && visible.length === 0 && <Leer icon={Search} titel={t("No matching services")} hinweis={t("Adjust your search or choose a different filter.")} />}
        <div className="connection-grid">{visible.map((s) => <ServerCard key={s.id} server={s} onChange={load} />)}</div>
      </div>
    </Page>
  );
}
