// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { aktualisiereWartet } from "@/hooks/use-wartet";
import { ShieldCheck, RefreshCw, Check, CheckCheck, X, Clock, Search, History } from "lucide-react";
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";
import { approvalLabel, approvalScope, offersTaskApproval, riskLabel } from "@/lib/approval-labels";
import { useSprache } from "@/lib/i18n";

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
  const { t, locale } = useSprache();
  const [filter, setFilter] = useState<"offen" | "verlauf" | "alle">("offen");
  const [suche, setSuche] = useState("");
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
      const daten = await res.json();
      // A proxy can return an error object with status 200.
      if (!Array.isArray(daten)) throw new Error(t("unerwartete Antwort vom Server"));
      if (request !== latest.current) return;
      setRows(daten);
      setError(null);
    } catch (err) {
      if (request === latest.current) setError(err instanceof Error ? apiMessage(err.message, t) : t("Fehler"));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
    // Offene Freigaben sollen zeitnah auftauchen, während Lukas wartet.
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
        setDecisionError(t("Entscheidung nicht gespeichert (HTTP {status}). Bitte erneut prüfen.", { status: res.status }));
        return;
      }
      await load();
      void aktualisiereWartet();
    } catch {
      setDecisionError(t("Entscheidung nicht bestätigt. Bitte vor einem neuen Versuch den Stand prüfen."));
    } finally {
      setBusy(null);
    }
  };

  const pending = rows.filter((r) => r.status === "pending" && !r.expired);
  const rest = rows.filter((r) => !(r.status === "pending" && !r.expired));
  const matches = (r: Approval) => `${r.tool} ${r.argumentsPreview}`.toLocaleLowerCase(locale).includes(suche.trim().toLocaleLowerCase(locale));
  const shownPending = filter === "verlauf" ? [] : pending.filter(matches);
  const shownRest = filter === "offen" ? [] : rest.filter(matches);
  const changeFilter = (next: typeof filter) => { setFilter(next); setLimit(20); };

  return (
    <Seite
      breit
      icon={ShieldCheck}
      titel={t("Freigaben")}
      unterzeile={t("Aktionen, die Lukas nur mit deiner ausdrücklichen Zustimmung ausführen darf.")}
      aktionen={
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Aktualisieren")}
        </button>
      }
    >
      {rows.length > 0 && <div className="workspace-stats" aria-label={t("Freigaben im Überblick")}>
        <div className="workspace-stat"><Clock /><div><strong>{(loading || error) && !rows.length ? "–" : pending.length}</strong><span>{t("Warten auf dich")}</span></div></div>
        <div className="workspace-stat"><CheckCheck /><div><strong>{(loading || error) && !rows.length ? "–" : rows.filter(r => r.status === "allowed" || r.status === "used").length}</strong><span>{t("Freigegeben")}</span></div></div>
        <div className="workspace-stat"><History /><div><strong>{(loading || error) && !rows.length ? "–" : rest.length}</strong><span>{t("Im Verlauf")}</span></div></div>
      </div>}
      <div className="workspace-filters" aria-label={t("Freigaben filtern")}>
        {([{ key: "offen", label: t("Offen"), count: pending.length }, { key: "verlauf", label: t("Verlauf"), count: rest.length }, { key: "alle", label: t("Alle"), count: rows.length }] as const).map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => changeFilter(item.key)}>{item.label}<span>{item.count}</span></button>)}
        <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Freigaben suchen")} placeholder={t("Aktion oder Inhalt suchen")} value={suche} onChange={e => { setSuche(e.target.value); setLimit(20); }} /></label>
      </div>
      {decisionError && <Fehler text={decisionError} />}
      {loading && rows.length === 0 && <Laedt was={t("Freigaben werden geladen…")} />}
      {error && <Fehler text={t("Die Freigaben liessen sich nicht laden. {fehler}", { fehler: error })} />}

      {pending.length === 0 && filter === "offen" && !suche && !loading && !error && (
        <Leer
          icon={ShieldCheck}
          titel={t("Nichts offen")}
          hinweis={t("Lukas wartet gerade auf keine Freigabe. Sobald er etwas Heikles vorhat, steht es hier.")}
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
            <Karte verzoegerung={staffel(idx)} className="ring-1 ring-[color:var(--warn-line)]">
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
                    {t("läuft ab um")}{" "}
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
                  <Check className="h-4 w-4" /> {t("Erlauben")}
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
                    <CheckCheck className="h-4 w-4" /> {t("Für die Aufgabe")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy !== null || !!error}
                  onClick={() => decide(r.id, "deny")}
                  className="flex items-center gap-1.5 rounded-full bg-destructive/12 px-4 py-2 text-sm text-[color:var(--bad)] transition-colors hover:bg-destructive/20"
                >
                  <X className="h-4 w-4" /> {t("Ablehnen")}
                </button>
              </div>

              {offersTaskApproval(r) && <p className="mt-2 text-xs text-muted-foreground">{approvalScope(t)}</p>}
              <details className="approval-details"><summary>{t("Geltungsbereich der Freigabe")}</summary><p className="mt-2 leading-relaxed">
                <strong className="font-medium text-foreground/80">{t("Erlauben")}</strong>{" "}
                {t("gilt einmal für genau diese Argumente. Bei Änderungen ist eine neue Freigabe nötig.")}
                {offersTaskApproval(r) && (
                  <>{" "}
                    <strong className="font-medium text-foreground/80">{t("Für die Aufgabe")}</strong>{" "}
                    {t("gilt für dieses Werkzeug in derselben Unterhaltung, auch mit anderen Argumenten. Standardmäßig endet die Freigabe nach 30 Minuten oder 25 Aufrufen, je nachdem, was zuerst eintritt.")}
                  </>
                )}
              </p></details>
            </Karte>
          </motion.div>
        ))}
        </AnimatePresence>
      </div>

      {!loading && !error && (suche || filter !== "offen") && shownPending.length + shownRest.length === 0 && <Leer icon={Search} titel={t("Keine passenden Freigaben")} hinweis={t("Ändere die Suche oder den ausgewählten Bereich.")} />}
      {shownRest.length > 0 && <section>
        <div className="workspace-subhead"><h2>{t("Entscheidungsverlauf")}</h2><p>{shownRest.length === 1 ? t("1 Eintrag") : t("{n} Einträge", { n: shownRest.length })}</p></div>
        <div className="approval-history">{shownRest.slice(0, limit).map(r => {
          const stand = r.expired && r.status === "pending" ? "expired" : r.status;
          return <div key={r.id} className="approval-history-row">
            <div><span className="font-mono text-[13px] break-all">{r.tool}</span><time dateTime={r.decidedAt ?? r.createdAt}>{new Date(r.decidedAt ?? r.createdAt).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time></div>
            <div className="flex flex-wrap gap-2"><Chip ton={TIER_TON[r.riskTier as keyof typeof TIER_TON] ?? "neutral"}>{riskLabel(r.riskTier, t)}</Chip><Chip ton={STATUS_TON[stand]}>{approvalLabel(stand, t)}</Chip></div>
          </div>;
        })}</div>
        {shownRest.length > limit && <button type="button" className="mt-4 min-h-11 w-full rounded-xl bg-muted/60 text-sm" onClick={() => setLimit(n => n + 20)}>{t("Weitere Entscheidungen anzeigen")}</button>}
      </section>}

    </Seite>
  );
}
