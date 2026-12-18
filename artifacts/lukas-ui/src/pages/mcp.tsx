// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Plug, RefreshCw, Plus, Trash2, ExternalLink, ChevronDown, ChevronRight, Search, CircleCheck, Wrench, AlertCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Seite, Leer, Laedt, Fehler } from "@/components/seite";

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

function ServerCard({ server, onChange }: { server: McpServer; onChange: () => void }) {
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
        // Anmeldung beim Anbieter passiert im Browser — danach kommt er über
        // den Callback zurück und die Seite zeigt den neuen Stand.
        window.location.href = r.authorizationUrl;
        return;
      }
      onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
    } finally {
      setBusy(false);
    }
  };

  const toggleTool = (name: string) => {
    const current = proposalSelection();
    const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name];
    patch({ selectedTools: next });
  };
  // Leere Auswahl = "die ersten paar automatisch". Fuer die Anzeige machen wir
  // daraus die tatsaechlich wirksame Liste, sonst sieht man keine Haken.
  const proposalSelection = () =>
    server.selectedTools.length ? server.selectedTools : server.tools.slice(0, 12).map((t) => t.name);

  const patch = async (values: Partial<Pick<McpServer, "riskTier" | "enabled" | "selectedTools">>) => {
    setBusy(true);
    try {
      await api(`/${server.id}`, { method: "PATCH", body: JSON.stringify(values) });
      onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("„{v1}“ wirklich entfernen? Die Anmeldung geht dabei verloren.", { v1: server.name }))) return;
    setBusy(true);
    try {
      await api(`/${server.id}`, { method: "DELETE" });
      onChange();
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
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
                {t("AUS")}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1 break-all">{server.url}</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button size="sm" disabled={busy} onClick={connect} className="gap-1.5">
            <ExternalLink className="w-4 h-4" />
            {server.authorized ? t("Neu verbinden") : t("Verbinden")}
          </Button>
          <Button size="sm" variant="outline" aria-label={t("{v1} entfernen", { v1: server.name })} disabled={busy} onClick={remove}>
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
            {proposalSelection().length} {t("von")} {server.tools.length} {t("Werkzeugen aktiv")}
          </button>
          {showTools && (
            <ul className="connection-tools mt-2 space-y-1">
              {server.tools.map((t) => {
                const an = proposalSelection().includes(t.name);
                return (
                  <li key={t.name} className="rounded-xl bg-muted/60 px-2.5 py-1.5 text-xs">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={an}
                        disabled={busy}
                        onChange={() => toggleTool(t.name)}
                        className="mt-0.5 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className={`break-all font-mono ${an ? "" : "text-muted-foreground"}`}>{t.name}</span>
                        {t.description && (
                          <p className="text-muted-foreground mt-0.5 break-words">{t.description}</p>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <details className="connection-settings"><summary>{t("Zugriff & Einstellungen")}</summary>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <label className="text-xs text-muted-foreground">
          {t("Freigabe:")}{" "}
          <select
            value={server.riskTier}
            disabled={busy}
            onChange={(e) => patch({ riskTier: e.target.value as McpServer["riskTier"] })}
            className="ml-1 rounded-lg bg-muted/60 px-2 py-1 text-xs outline-none"
          >
            <option value="R1">{t("R1 — ohne Rückfrage")}</option>
            <option value="R2">{t("R2 — Freigabe nötig")}</option>
            <option value="R3">{t("R3 — Freigabe nötig")}</option>
          </select>
        </label>
        <label className="text-xs text-muted-foreground flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={server.enabled}
            disabled={busy}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {t("aktiv")}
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
       * Geprueft, statt blind uebernommen. `data.servers` war ungeprueft; kam
       * etwas anderes zurueck als erwartet — ein Fehlerobjekt mit 200, die
       * HTML-Seite eines Proxys —, warf `servers.length` weiter unten, und
       * React riss die GANZE Seite mit: schwarzer Bildschirm statt einer
       * leeren Liste. Beim Durchsehen der Seiten ist genau das passiert.
       */
      setServers(Array.isArray(data?.servers) ? data.servers : []);
      setCallback(typeof data?.callbackUrl === "string" ? data.callbackUrl : "");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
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
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
    } finally {
      setAdding(false);
    }
  };

  const connected = servers.filter(s => s.status === "connected" && s.enabled);
  const needsAttention = servers.filter(s => s.status === "error" || s.status === "awaiting_auth");
  const visible = servers.filter(s => `${s.name} ${s.url}`.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")) && (filter === "alle" || (filter === "aktiv" ? s.status === "connected" && s.enabled : s.status === "error" || s.status === "awaiting_auth")));

  return (
    <Seite
      breit
      icon={Plug}
      titel={t("Verbindungen")}
      unterzeile={t("Deine Dienste. Lukas’ Werkzeuge. Du behältst die Kontrolle.")}
      aktionen={<>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Aktualisieren")}
        </button>
        <Button onClick={() => setOpen(true)} className="gap-2"><Plus size={16} /> {t("Verbindung hinzufügen")}</Button>
      </>}
    >
      <div className="space-y-5">
        <div className="workspace-stats" aria-label={t("Verbindungsübersicht")}>
          <div className="workspace-stat"><CircleCheck /><div><strong>{(loading || error) && !servers.length ? "–" : connected.length}</strong><span>{t("Aktive Dienste")}</span></div></div>
          <div className="workspace-stat"><Wrench /><div><strong>{(loading || error) && !servers.length ? "–" : connected.reduce((sum, server) => sum + (server.selectedTools.length ? server.selectedTools.filter(name => server.tools.some(t => t.name === name)).length : Math.min(12, server.tools.length)), 0)}</strong><span>{t("Aktive Werkzeuge")}</span></div></div>
          <div className="workspace-stat"><AlertCircle /><div><strong>{(loading || error) && !servers.length ? "–" : needsAttention.length}</strong><span>{t("Bitte prüfen")}</span></div></div>
        </div>
        <div className="workspace-filters" aria-label={t("Verbindungen filtern")}>
          {([{ key: "alle", label: t("Alle Dienste") }, { key: "aktiv", label: t("Aktiv") }, { key: "pruefen", label: t("Prüfen") }] as const).map(f => <button type="button" key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}
          <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Verbindungen suchen")} placeholder={t("Dienst suchen")} value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-2xl">
            <DialogHeader><DialogTitle>{t("Verbindung hinzufügen")}</DialogTitle><DialogDescription>{t("Verbinde einen Dienst über seine MCP-Adresse.")}</DialogDescription></DialogHeader>
        <div className="card-soft space-y-3 rounded-3xl p-5">

          <div className="flex flex-col gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("Name, z.B. Kalender")}
              aria-label={t("Name des Servers")}
              className="h-11 min-w-0 w-full flex-1 rounded-full bg-muted/60 px-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
              data-testid="input-mcp-name"
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…/mcp"
              aria-label={t("Adresse des Servers")}
              className="h-11 min-w-0 w-full flex-[2] rounded-full bg-muted/60 px-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
              data-testid="input-mcp-url"
            />
            <button
              type="button"
              onClick={add}
              disabled={adding || !name.trim() || !url.trim()}
              className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
            >
              <Plus className="h-4 w-4" /> {t("Anlegen")}
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t("Lege den Dienst an und wähle anschließend „Verbinden“. Wenn nötig, meldest du dich beim Anbieter an und kehrst danach hierher zurück.")}
          </p>
          {callback && (
            <p className="text-[11px] break-all text-muted-foreground">
              {t("Falls ein Anbieter nach einer Redirect-URL fragt:")}{" "}
              <span className="font-mono">{callback}</span>
            </p>
          )}
        </div>

            {error && <Fehler text={error} />}
          </DialogContent>
        </Dialog>

        {error && <Fehler text={error} />}
        {loading && servers.length === 0 && <Laedt />}

        {!loading && !error && servers.length === 0 && (
          <Leer
            icon={Plug}
            titel={t("Dein Netzwerk beginnt hier")}
            hinweis={t("Über MCP kann Lukas Werkzeuge fremder Dienste mitbenutzen — einen Kalender etwa, oder eine Ablage.")}
          />
        )}

        {!loading && !error && servers.length > 0 && visible.length === 0 && <Leer icon={Search} titel={t("Keine passenden Dienste")} hinweis={t("Ändere die Suche oder wähle einen anderen Filter.")} />}
        <div className="connection-grid">{visible.map((s) => <ServerCard key={s.id} server={s} onChange={load} />)}</div>
      </div>
    </Seite>
  );
}
