// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
import { useSprache } from "@/lib/i18n";
import { approvalScope, offersTaskApproval, riskLabel } from "@/lib/approval-labels";

import { aktualisiereWartet } from "@/hooks/use-pending";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type WartendeMeldung = {
  id: number;
  betreff: string;
  text: string;
  dringend: boolean;
  createdAt: string;
  veraltet?: boolean;
  geprueftAt?: string | null;
};

type WartendeFreigabe = {
  id: number;
  tool: string;
  riskTier: string;
  argumentsPreview: string;
  expiresAt: string;
};

type Wartet = {
  meldungen: WartendeMeldung[];
  freigaben: WartendeFreigabe[];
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
export function WartetAufDich({ kompakt = false }: { kompakt?: boolean } = {}) {
  const { t, locale, sprache } = useSprache();
  const [failed, setFailed] = useState<"reply" | "decision" | null>(null);
  const [stale, setStale] = useState(false);
  const [daten, setDaten] = useState<Wartet | null>(null);
  const [entwuerfe, setEntwuerfe] = useState<Record<number, string>>({});
  const [beschaeftigt, setBeschaeftigt] = useState<string | null>(null);

  const latest = useRef(0);
  const laden = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await fetch(`${BASE}/api/lukas/wartet`, { headers: authHeaders() });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!Array.isArray(data?.freigaben) || !Array.isArray(data?.meldungen)) throw new Error();
      if (request !== latest.current) return;
      setDaten(data);
      setStale(false);
    } catch {
      // Keep locally edited replies visible if the next refresh fails.
      if (request === latest.current) setStale(true);
    }
  }, []);

  useEffect(() => {
    void laden();
    const timer = setInterval(laden, 10_000);
    return () => clearInterval(timer);
  }, [laden]);

  const antworten = async (id: number, report = false) => {
    const antwort = (entwuerfe[id] ?? "").trim();
    if ((!report && !antwort) || beschaeftigt !== null || stale) return;
    setFailed(null);
    setBeschaeftigt(`m${id}`);
    try {
      const response = await fetch(`${BASE}/api/lukas/meldungen/${id}/${report ? "read" : "antwort"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: report ? undefined : JSON.stringify({ antwort }),
      });
      if (!response.ok) throw new Error();
      // Typing can continue while we wait. Only clear what was submitted.
      setEntwuerfe((v) => v[id] === entwuerfe[id] ? { ...v, [id]: "" } : v);
      await laden();
      void aktualisiereWartet();
    } catch {
      setFailed("reply");
    } finally {
      setBeschaeftigt(null);
    }
  };

  const entscheide = async (
    id: number,
    was: "allow" | "deny" | "allow-auftrag",
  ) => {
    if (beschaeftigt !== null || stale) return;
    setFailed(null);
    setBeschaeftigt(`f${id}`);
    try {
      const response = await fetch(`${BASE}/api/lukas/approvals/${id}/${was}`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error();
      await laden();
      void aktualisiereWartet();
    } catch {
      setFailed("decision");
    } finally {
      setBeschaeftigt(null);
    }
  };

  const alert = (failed || stale) && (
    <p role="alert" className="text-sm text-[color:var(--warn)]">
      {failed === "reply" && t("Reply unconfirmed. Your draft is still here. Check the history before sending it again.")}
      {failed === "decision" && t("Decision unconfirmed. Check the current status before trying again.")}
      {stale && <>{" "}{t("Could not load the current status.")}</>}
    </p>
  );
  if (!daten) return alert || null;
  const { meldungen, freigaben } = daten;
  const nichtsOffen = meldungen.length === 0 && freigaben.length === 0;
  if (nichtsOffen && (stale || failed)) return alert;
  const messageCount = daten.gesamt?.meldungen ?? meldungen.length;
  const approvalCount = daten.gesamt?.freigaben ?? freigaben.length;

  if (nichtsOffen && kompakt) return null;

  if (nichtsOffen) {
    return (
      <section className="card-soft rounded-3xl px-5 py-4 text-sm text-muted-foreground">
        {t("Nothing pending. Lukas needs no replies or approvals right now.")}
      </section>
    );
  }

  const mehr = (gezeigt: number, gesamt: number) =>
    gesamt > gezeigt ? ` · ${t("and {n} more", { n: gesamt - gezeigt })}` : "";

  return (
    <section className="wartet-liste space-y-4">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Inbox className="h-4 w-4" /> {t("Waiting for you")}
      </h2>

      {alert}
      <AnimatePresence initial={false}>
      {freigaben.map((f) => (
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
                disabled={beschaeftigt !== null || stale}
                onClick={() => entscheide(f.id, "allow")}
              >
                <Check className="h-4 w-4" /> {t("Allow once")}
              </Button>
              {offersTaskApproval(f, true) && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="gap-1.5"
                  disabled={beschaeftigt !== null || stale}
                  onClick={() => entscheide(f.id, "allow-auftrag")}
                  title={approvalScope(t)}
                >
                  <CheckCheck className="h-4 w-4" /> {t("Allow for this task")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={beschaeftigt !== null || stale}
                onClick={() => entscheide(f.id, "deny")}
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
      {meldungen.map((m) => (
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
                locale: sprache === "de" ? de : enUS,
              })}
            </span>
          </div>

          {m.veraltet && <p className="text-xs text-[color:var(--warn)]">{t("Older message. Check whether it still blocks work.")}</p>}
          {m.geprueftAt && <p className="text-xs text-muted-foreground">{t("Confirmed by you")} · {new Date(m.geprueftAt).toLocaleString(locale)}</p>}
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
            {m.text}
          </p>

          {isDailyReport(m) ? <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">{t("Automatic report. No reply needed.")}</span>
            <Button size="sm" variant="outline" disabled={beschaeftigt !== null || stale} onClick={() => antworten(m.id, true)}>
              <CheckCheck />{t("Mark as read")}
            </Button>
          </div> : <>
          <Textarea
            value={entwuerfe[m.id] ?? ""}
            onChange={(e) =>
              setEntwuerfe((v) => ({ ...v, [m.id]: e.target.value }))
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
                !(entwuerfe[m.id] ?? "").trim() || beschaeftigt !== null || stale
              }
              onClick={() => antworten(m.id)}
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
        {mehr(freigaben.length, approvalCount)} ·{" "}
        {messageCount === 1 ? t("1 message") : t("{n} messages", { n: messageCount })}
        {mehr(meldungen.length, messageCount)}
      </div>
    </section>
  );
}
