// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { aktualisiereWartet as updatePending } from "@/hooks/use-pending";
import { ShieldCheck, RefreshCw, Check, CheckCheck, X, Clock, Search, History } from "lucide-react";
import { Seite as Page, Karte as Card, Chip, Leer, Laedt as Loading, Fehler as ErrorValue, staffel as stagger } from "@/components/page";
import { approvalLabel, approvalScope, offersTaskApproval, riskLabel } from "@/lib/approval-labels";
import { useSprache as useLanguage } from "@/lib/i18n";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Approval = {
  id: number;
  conversationId: number | null;
  tool: string;
  riskTier: string;
  argumentsPreview: string;
  status: "pending" | "allowed" | "denied" | "used" | "expired";
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  expired: boolean;
};

// Preserve the same risk colours when switching languages.
const TIER_TON = {
  R0: "neutral",
  R1: "neutral",
  R2: "warnung",
  R3: "schlecht",
} as const;

const STATUS_TON = {
  pending: "warnung",
  allowed: "gut",
  used: "gut",
  denied: "schlecht",
  expired: "neutral",
} as const;

export default function Approvals() {
  const { t, locale } = useLanguage();
  const [filter, setFilter] = useState<"offen" | "verlauf" | "alle">("offen");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const authHeaders = (): Record<string, string> => {
    const token = localStorage.getItem("lukas_token");
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    try {
      const res = await fetch(`${BASE}/api/lukas/approvals`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // A proxy can return an error object with status 200.
      if (!Array.isArray(data)) throw new Error(t("Unexpected response from the server"));
      if (request !== latest.current) return;
      setRows(data);
      setError(null);
    } catch (err) {
      if (request === latest.current) setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
    // Open permits are expected to show up in a timely manner while Lukas waits.
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const decide = async (id: number, action: "allow" | "deny" | "allow-auftrag") => {
    if (busy !== null || error) return;
    setBusy(id);
    setDecisionError(null);
    try {
      const res = await fetch(`${BASE}/api/lukas/approvals/${id}/${action}`, { method: "POST", headers: authHeaders() });
      if (!res.ok) {
        setDecisionError(t("Decision was not saved (HTTP {status}). Check the current status.", { status: res.status }));
        return;
      }
      await load();
      void updatePending();
    } catch {
      setDecisionError(t("Decision unconfirmed. Check the current status before trying again."));
    } finally {
      setBusy(null);
    }
  };

  const pending = rows.filter((r) => r.status === "pending" && !r.expired);
  const rest = rows.filter((r) => !(r.status === "pending" && !r.expired));
  const matches = (r: Approval) => `${r.tool} ${r.argumentsPreview}`.toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale));
  const shownPending = filter === "verlauf" ? [] : pending.filter(matches);
  const shownRest = filter === "offen" ? [] : rest.filter(matches);
  const changeFilter = (next: typeof filter) => { setFilter(next); setLimit(20); };

  return (
    <Page
      breit
      icon={ShieldCheck}
      titel={t("Approvals")}
      unterzeile={t("Lukas needs your explicit permission for these actions.")}
      aktionen={
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Refresh")}
        </button>
      }
    >
      {rows.length > 0 && <div className="workspace-stats" aria-label={t("Approval summary")}>
        <div className="workspace-stat"><Clock /><div><strong>{(loading || error) && !rows.length ? "–" : pending.length}</strong><span>{t("Awaiting your decision")}</span></div></div>
        <div className="workspace-stat"><CheckCheck /><div><strong>{(loading || error) && !rows.length ? "–" : rows.filter(r => r.status === "allowed" || r.status === "used").length}</strong><span>{t("Approved")}</span></div></div>
        <div className="workspace-stat"><History /><div><strong>{(loading || error) && !rows.length ? "–" : rest.length}</strong><span>{t("In history")}</span></div></div>
      </div>}
      <div className="workspace-filters" aria-label={t("Filter approvals")}>
        {([{ key: "offen", label: t("Pending"), count: pending.length }, { key: "verlauf", label: t("History"), count: rest.length }, { key: "alle", label: t("All"), count: rows.length }] as const).map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => changeFilter(item.key)}>{item.label}<span>{item.count}</span></button>)}
        <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Search approvals")} placeholder={t("Search actions or details")} value={search} onChange={e => { setSearch(e.target.value); setLimit(20); }} /></label>
      </div>
      {decisionError && <ErrorValue text={decisionError} />}
      {loading && rows.length === 0 && <Loading was={t("Loading approvals…")} />}
      {error && <ErrorValue text={t("Could not load approvals. {fehler}", { fehler: error })} />}

      {pending.length === 0 && filter === "offen" && !search && !loading && !error && (
        <Leer
          icon={ShieldCheck}
          titel={t("Nothing pending")}
          hinweis={t("No requests need your approval right now. Actions that need your permission will appear here.")}
        />
      )}

      <div className="approval-queue">
        {/* Schlüssel am Filter: beim Umschalten verschwinden Karten sofort,
            nur eine Entscheidung lässt sie hinausgleiten. */}
        <AnimatePresence initial={false} key={filter}>
        {shownPending.map((r, idx) => (
          <motion.div
            key={r.id}
            data-testid={`approval-${r.id}`}
            layout
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
          >
            {/*
              Die offenen Freigaben tragen als Einzige einen farbigen Rand —
              hier ist es keine Zierde, sondern die Aussage: DAS wartet auf
              dich. Der Verlauf darunter bleibt ruhig.
            */}
            <Card verzoegerung={stagger(idx)} className="ring-1 ring-[color:var(--warn-line)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Mono bleibt: das ist ein Werkzeugname aus dem Code,
                        kein Wort der Umgangssprache. */}
                    <span className="font-mono text-[15px] font-medium break-all">{r.tool}</span>
                    <Chip ton={TIER_TON[r.riskTier as keyof typeof TIER_TON] ?? "neutral"}>
                      {riskLabel(r.riskTier, t)}
                    </Chip>
                  </div>
                  <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    {t("Expires at")}{" "}
                    {new Date(r.expiresAt).toLocaleTimeString(locale, {
                      hour: "2-digit",
                      minute: "2-digit", timeZoneName: "short",
                    })}
                  </p>
                </div>
              </div>

              <pre className="mt-3 overflow-x-auto rounded-2xl bg-muted p-3.5 text-xs leading-relaxed break-words whitespace-pre-wrap">
                {r.argumentsPreview}
              </pre>

              <div className="approval-actions mt-4">
                <button
                  type="button"
                  disabled={busy !== null || !!error}
                  onClick={() => decide(r.id, "allow")}
                  className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03]"
                >
                  <Check className="h-4 w-4" /> {t("Allow once")}
                </button>
                {/* Bei R3 bewusst nicht: Geld, Zugangsdaten und
                    Unumkehrbares bleiben Einzelentscheidungen. */}
                {offersTaskApproval(r) && (
                  <button
                    type="button"
                    disabled={busy !== null || !!error}
                    onClick={() => decide(r.id, "allow-auftrag")}
                    title={approvalScope(t)}
                    className="flex items-center gap-1.5 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-[var(--hd-hover)]"
                  >
                    <CheckCheck className="h-4 w-4" /> {t("Allow for this task")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy !== null || !!error}
                  onClick={() => decide(r.id, "deny")}
                  className="flex items-center gap-1.5 rounded-full bg-destructive/12 px-4 py-2 text-sm text-[color:var(--bad)] transition-colors hover:bg-destructive/20"
                >
                  <X className="h-4 w-4" /> {t("Deny")}
                </button>
              </div>

              {offersTaskApproval(r) && <p className="mt-2 text-xs text-muted-foreground">{approvalScope(t)}</p>}
              <details className="approval-details"><summary>{t("What this approval covers")}</summary><p className="mt-2 leading-relaxed">
                <strong className="font-medium text-foreground/80">{t("Allow once")}</strong>{" "}
                {t("applies once to these exact arguments. Changes require a new approval.")}
                {offersTaskApproval(r) && (
                  <>{" "}
                    <strong className="font-medium text-foreground/80">{t("Allow for this task")}</strong>{" "}
                    {t("applies to this tool in the same conversation, even with different arguments. By default, it ends after 30 minutes or 25 calls, whichever comes first.")}
                  </>
                )}
              </p></details>
            </Card>
          </motion.div>
        ))}
        </AnimatePresence>
      </div>

      {!loading && !error && (search || filter !== "offen") && shownPending.length + shownRest.length === 0 && <Leer icon={Search} titel={t("No matching approvals")} hinweis={t("Change the search or select a different filter.")} />}
      {shownRest.length > 0 && <section>
        <div className="workspace-subhead"><h2>{t("Decision history")}</h2><p>{shownRest.length === 1 ? t("1 entry") : t("{n} entries", { n: shownRest.length })}</p></div>
        <div className="approval-history">{shownRest.slice(0, limit).map(r => {
          const stand = r.expired && r.status === "pending" ? "expired" : r.status;
          return <div key={r.id} className="approval-history-row">
            <div><span className="font-mono text-[13px] break-all">{r.tool}</span><time dateTime={r.decidedAt ?? r.createdAt}>{new Date(r.decidedAt ?? r.createdAt).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time></div>
            <div className="flex flex-wrap gap-2"><Chip ton={TIER_TON[r.riskTier as keyof typeof TIER_TON] ?? "neutral"}>{riskLabel(r.riskTier, t)}</Chip><Chip ton={STATUS_TON[stand]}>{approvalLabel(stand, t)}</Chip></div>
          </div>;
        })}</div>
        {shownRest.length > limit && <button type="button" className="mt-4 min-h-11 w-full rounded-xl bg-muted/60 text-sm" onClick={() => setLimit(n => n + 20)}>{t("Show more decisions")}</button>}
      </section>}

    </Page>
  );
}
