// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { SmsAlert } from "@/components/sms-alert";
import { isDailyReport } from "@/lib/daily-report";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Inbox,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { AnimatePresence, motion } from "framer-motion";
import { de, enUS } from "date-fns/locale";
import { useLanguage } from "@/lib/i18n";
import { approvalScope, offersTaskApproval, riskLabel } from "@/lib/approval-labels";

import { updatePending, validInboxPage } from "@/hooks/use-pending";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type PendingNotice = {
  id: number;
  betreff: string;
  text: string;
  dringend: boolean;
  smsId?: number;
  smsStatus?: string | null;
  createdAt: string;
  veraltet?: boolean;
  geprueftAt?: string | null;
};

type PendingApproval = {
  id: number;
  tool: string;
  riskTier: string;
  argumentsPreview: string;
  expiresAt: string;
};

type Pending = {
  meldungen: PendingNotice[];
  freigaben: PendingApproval[];
  gesamt: { meldungen: number; freigaben: number };
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const TIER_STYLE: Record<string, string> = {
  R0: "bg-muted/60 text-muted-foreground",
  R1: "bg-muted/60 text-muted-foreground",
  R2: "bg-[var(--warn-soft)] text-[color:var(--warn)]",
  R3: "bg-[var(--bad-soft)] text-[color:var(--bad)]",
};

// Both entry points show the same risk words and preserve original arguments.
export function NeedsAttention({ kompakt: compact = false, onCount }: {
  kompakt?: boolean;
  onCount?: (total: number | null) => void;
} = {}) {
  const { t, locale, sprache: language } = useLanguage();
  const [failed, setFailed] = useState<"reply" | "report" | "decision" | null>(null);
  const [stale, setStale] = useState(false);
  const [dataValue, setData] = useState<Pending | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await fetch(`${BASE}/api/lukas/wartet`, { headers: authHeaders() });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!validInboxPage(data)) throw new Error();
      if (request !== latest.current) return;
      setData(data);
      setStale(false);
      onCount?.(data.gesamt.meldungen + data.gesamt.freigaben);
    } catch {
      // Keep locally edited replies visible if the next refresh fails.
      if (request === latest.current) {
        setStale(true);
        onCount?.(null);
      }
    }
  }, [onCount]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 10_000);
    return () => { latest.current++; clearInterval(timer); };
  }, [load]);

  const answers = async (id: number, report = false) => {
    const answer = (drafts[id] ?? "").trim();
    if ((!report && !answer) || busy !== null || stale) return;
    setFailed(null);
    setBusy(`m${id}`);
    try {
      const response = await fetch(`${BASE}/api/lukas/meldungen/${id}/${report ? "read" : "antwort"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: report ? undefined : JSON.stringify({ antwort: answer }),
      });
      if (!response.ok || (report && (await response.json())?.ok !== true)) throw new Error();
      // Typing can continue while we wait. Only clear what was submitted.
      setDrafts((v) => v[id] === drafts[id] ? { ...v, [id]: "" } : v);
      await load();
      void updatePending();
    } catch {
      setFailed(report ? "report" : "reply");
    } finally {
      setBusy(null);
    }
  };

  const decide = async (
    id: number,
    was: "allow" | "deny" | "allow-auftrag",
  ) => {
    if (busy !== null || stale) return;
    setFailed(null);
    setBusy(`f${id}`);
    try {
      const response = await fetch(`${BASE}/api/lukas/approvals/${id}/${was}`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error();
      await load();
      void updatePending();
    } catch {
      setFailed("decision");
    } finally {
      setBusy(null);
    }
  };

  const alert = (failed || stale) && (
    <p role="alert" className="text-sm text-[color:var(--warn)]">
      {failed === "report" && t("Could not mark report as read.")}
      {failed === "reply" && t("Reply unconfirmed. Your draft is still here. Check the history before sending it again.")}
      {failed === "decision" && t("Decision unconfirmed. Check the current status before trying again.")}
      {stale && <>{" "}{t("Could not load the current status.")}</>}
    </p>
  );
  if (!dataValue) return alert || null;
  const { meldungen: notifications, freigaben: approvals } = dataValue;
  const nothingPending = notifications.length === 0 && approvals.length === 0;
  if (nothingPending && (stale || failed)) return alert;
  const messageCount = dataValue.gesamt?.meldungen ?? notifications.length;
  const approvalCount = dataValue.gesamt?.freigaben ?? approvals.length;

  if (nothingPending && compact) {
    return <p className="kachel-ruhe">{t("All done. Lukas needs nothing from you right now.")}</p>;
  }

  if (nothingPending) {
    return (
      <section className="card-soft rounded-3xl px-5 py-4 text-sm text-muted-foreground">
        {t("Nothing pending. Lukas needs no replies or approvals right now.")}
      </section>
    );
  }

  const more = (shown: number, total: number) =>
    total > shown ? ` · ${t("and {n} more", { n: total - shown })}` : "";

  return (
    <section className="wartet-liste space-y-4">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Inbox className="h-4 w-4" /> {t("Waiting for you")}
      </h2>

      {alert}
      <AnimatePresence initial={false}>
      {approvals.map((f) => (
        <motion.div
          layout
          key={`f${f.id}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, x: 48, transition: { duration: 0.22 } }}
          className="card-soft wartet-eintrag wartet-eintrag--freigabe space-y-3 rounded-3xl p-5"
          data-testid={`wartet-freigabe-${f.id}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="font-mono font-medium">{f.tool}</span>
                <span
                  className={`rounded-full px-2.5 py-[3px] text-[11px] font-medium leading-none ${TIER_STYLE[f.riskTier] ?? ""}`}
                >
                  {riskLabel(f.riskTier, t)}
                </span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {t("Expires at #2")}{" "}
                {new Date(f.expiresAt).toLocaleTimeString(locale, {
                  hour: "2-digit",
                  minute: "2-digit", timeZoneName: "short",
                })}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className="gap-1.5"
                disabled={busy !== null || stale}
                onClick={() => decide(f.id, "allow")}
              >
                <Check className="h-4 w-4" /> {t("Allow once")}
              </Button>
              {offersTaskApproval(f, true) && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="gap-1.5"
                  disabled={busy !== null || stale}
                  onClick={() => decide(f.id, "allow-auftrag")}
                  title={approvalScope(t)}
                >
                  <CheckCheck className="h-4 w-4" /> {t("Allow for this task")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={busy !== null || stale}
                onClick={() => decide(f.id, "deny")}
              >
                <X className="h-4 w-4" /> {t("Deny")}
              </Button>
            </div>
          </div>
          {offersTaskApproval(f, true) && <p className="text-xs text-muted-foreground">{approvalScope(t)}</p>}
          <pre className="overflow-x-auto rounded-2xl bg-muted p-3.5 text-xs break-words whitespace-pre-wrap">
            {f.argumentsPreview}
          </pre>
        </motion.div>
      ))}

      {/* Messages with editable replies */}
      {notifications.map((m) => (
        <motion.div
          layout
          key={`m${m.id}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, x: 48, transition: { duration: 0.22 } }}
          className={`card-soft wartet-eintrag space-y-3 rounded-3xl p-5 ${m.dringend ? "wartet-eintrag--dringend" : ""}`}
          data-testid={`wartet-meldung-${m.id}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2 font-medium">
              {m.dringend && (
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--warn)]"
                  aria-label={t("urgent")}
                />
              )}
              <span className="text-pretty">{m.betreff}</span>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatDistanceToNow(new Date(m.createdAt), {
                addSuffix: true,
                locale: language === "de" ? de : enUS,
              })}
            </span>
          </div>

          {m.veraltet && <p className="text-xs text-[color:var(--warn)]">{t("Older message. Check whether it still blocks work.")}</p>}
          {m.geprueftAt && <p className="text-xs text-muted-foreground">{t("Confirmed by you")} · {new Date(m.geprueftAt).toLocaleString(locale)}</p>}
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {m.text}
          </p>

          {(isDailyReport(m) || m.smsId) ? <div className="flex flex-wrap items-center justify-between gap-2">
            {m.smsId ? <SmsAlert smsId={m.smsId} smsStatus={m.smsStatus}/> : <span className="text-sm text-muted-foreground">{t("Automatic report. No reply needed.")}</span>}
            <Button size="sm" variant="outline" disabled={busy !== null || stale} onClick={() => answers(m.id, true)}>
              <CheckCheck />{t("Mark as read")}
            </Button>
          </div> : <>
          <Textarea
            value={drafts[m.id] ?? ""}
            onChange={(e) =>
              setDrafts((v) => ({ ...v, [m.id]: e.target.value }))
            }
            placeholder={t("Your reply. One sentence is usually enough.")}
            className="min-h-[70px] resize-none text-sm"
            aria-label={t("Reply to {betreff}", { betreff: m.betreff })}
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              className="gap-2"
              disabled={
                !(drafts[m.id] ?? "").trim() || busy !== null || stale
              }
              onClick={() => answers(m.id)}
            >
              <Send className="h-4 w-4" /> {t("Reply")}
            </Button>
          </div>
          </>}
        </motion.div>
      ))}
      </AnimatePresence>

      <div className="text-xs text-muted-foreground">
        {approvalCount === 1 ? t("1 approval") : t("{n} approvals", { n: approvalCount })}
        {more(approvals.length, approvalCount)} ·{" "}
        {messageCount === 1 ? t("1 message") : t("{n} messages", { n: messageCount })}
        {more(notifications.length, messageCount)}
      </div>
    </section>
  );
}

// Preserve the existing module API for consumers.
export { NeedsAttention as WartetAufDich };
