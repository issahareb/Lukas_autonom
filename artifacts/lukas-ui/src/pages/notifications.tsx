// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { SmsAlert } from "@/components/sms-alert";
import { NoticeQuestion } from "@/components/notice-question";
import { DailyReports, ReportBody, type DailyReport } from "@/components/daily-reports";
import type { ReportFacts } from "@workspace/api-client-react";
import { isDailyReport } from "@/lib/daily-report";
import { useLanguage } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { updatePending } from "@/hooks/use-pending";
import { Textarea } from "@/components/ui/textarea";
import { Inbox, AlertTriangle, Check, Loader2, Send } from "lucide-react";
import { Page, Chip, EmptyState, Loading, stagger } from "@/components/page";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Notice = {
  id: number;
  betreff: string;
  text: string;
  dringend: boolean;
  smsId?: number;
  smsStatus?: string | null;
  status: "offen" | "erledigt";
  antwort: string | null;
  createdAt: string;
  erledigtAt: string | null;
  geprueftAt?: string | null;
  veraltet?: boolean;
  report?: ReportFacts | null;
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/*
 * What Lukas needs from the operator. Consciously, a page of his own and no chat history: a message
 * has a state. It's OPEN until the operator responds — and that's what you want to see without
 * searching. In the chat, it would go down between messages. The answer is obligatory and not
 * decorative: it goes back to Lukas and is the reason why he can continue working again, so the
 * field is right on the open message and not behind a click.
 */
export default function Notifications() {
  const { t, locale } = useLanguage();
  const [rows, setRows] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [mergeGoals, setMergeGoals] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [oldShow, setOldShow] = useState(false);
  const [sending, setSending] = useState<number | null>(null);

  const load = useCallback(() => {
    return fetch(`${BASE}/api/lukas/meldungen`, { headers: authHeaders() })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d: Notice[]) => { setRows(Array.isArray(d) ? d : []); setError(""); })
      .catch(() => setError(t("Could not refresh notifications.")))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    void load();
    // He also reports while you look — every 30 seconds.
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const answers = async (id: number, complete = false, report = false) => {
    const answer = complete ? t("Marked as resolved.") : (drafts[id] ?? "").trim();
    if (!report && !answer) return;
    setSending(id);
    try {
      const response = await fetch(`${BASE}/api/lukas/meldungen/${id}/${report ? "read" : "antwort"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: report ? undefined : JSON.stringify({ antwort: answer }),
      });
      if (!response.ok || (report && (await response.json())?.ok !== true)) throw new Error();
      setDrafts((v) => ({ ...v, [id]: "" }));
      load();
      void updatePending();
    } catch { setError(report ? t("Could not mark report as read.") : t("Could not save your reply. Your draft is still here.")); } finally {
      setSending(null);
    }
  };

  const confirm = async (id: number) => {
    setSending(id);
    try {
      const r = await fetch(`${BASE}/api/lukas/meldungen/${id}/bestaetigen`, {method: "POST", headers: authHeaders()});
      if (!r.ok) throw new Error();
      load();
      void updatePending();
    } catch { setError(t("Could not acknowledge the notification.")); }
    finally { setSending(null); }
  };
  const summarize = async (id: number) => {
    setSending(id);
    try {
      const r = await fetch(`${BASE}/api/lukas/meldungen/${id}/zusammenfassen`, { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ zielId: Number(mergeGoals[id]) }) });
      if (!r.ok) throw new Error();
      load();
      void updatePending();
    } catch { setError(t("Could not merge notifications.")); }
    finally { setSending(null); }
  };
  const readReports = async (ids: number[]) => {
    setSending(ids[0] ?? null);
    let failed = false;
    try {
      for (const id of ids) {
        const response = await fetch(`${BASE}/api/lukas/meldungen/${id}/read`, { method: "POST", headers: authHeaders() });
        if (!response.ok || (await response.json())?.ok !== true) throw new Error();
      }
    } catch { failed = true; }
    // Some may be read already. The list shows what is left before the message says so.
    await load();
    if (failed) setError(t("Could not mark report as read."));
    void updatePending();
    setSending(null);
  };
  const open = rows.filter((m) => m.status === "offen");
  const reports = open.filter((m): m is Notice & DailyReport => !!m.report);
  const pending = open.filter((m) => !m.report);
  // A report waits only if an action ended without a clear result. Everything else in it is for information.
  const waiting = pending.length + reports.filter((m) => m.report.toSettle > 0).length;
  const old = pending.filter(m => m.veraltet);
  const visible = pending.filter(m => !m.veraltet || oldShow);
  const done = rows.filter((m) => m.status !== "offen");

  return (
    <Page
      titel={t("Notifications")}
      unterzeile={t("What Lukas needs from you to continue.")}
      aktionen={
        <Chip ton={waiting > 0 ? "warnung" : "neutral"}>
          {waiting > 0 ? t("{v1} pending", { v1: waiting }) : t("nothing pending")}
        </Chip>
      }
    >
      <div className="space-y-9">
        {loading && <Loading />}
        {error && <p role="alert" className="text-sm text-[color:var(--warn)]">{error}</p>}
        {old.length > 0 && <div className="card-soft rounded-3xl p-4 text-sm space-y-2"><p>{old.length} {t("older notification(s) awaiting confirmation. They stay open until reviewed. Their current impact is unknown.")}</p><button onClick={() => setOldShow(v => !v)} className="underline">{oldShow ? t("Collapse older notifications") : t("Review older notifications")}</button></div>}

        {!loading && !error && rows.length === 0 && (
          <EmptyState
            icon={Inbox}
            titel={t("No notifications from Lukas yet")}
            hinweis={t("Requests for decisions, access or answers will appear here.")}
          />
        )}

        {pending.length > 0 && (
          <section className="space-y-3">
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">
              {t("Waiting for you (")}{pending.length})
            </h2>
            <AnimatePresence initial={false}>
            {visible.map((m, i) => (
              <motion.div
                key={m.id}
                layout
                exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                className={`card-soft rise space-y-3 rounded-3xl p-5 ${
                  m.dringend ? "ring-1 ring-[color:var(--warn-line)]" : ""
                }`}
                style={{ animationDelay: `${stagger(i)}ms` }}
              >
                <div className="space-y-1">
                  <div className="font-medium flex items-start gap-2">
                    {m.dringend && (
                      <AlertTriangle
                        className="w-4 h-4 text-[color:var(--warn)] shrink-0 mt-1"
                        aria-label={t("urgent")}
                      />
                    )}
                    {/* Kein truncate: der Betreff ist die wichtigste Zeile der
                        ganzen Seite und darf umbrechen statt zu verschwinden. */}
                    <span className="text-pretty">{m.betreff}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(m.createdAt), { addSuffix: true, locale: locale === "de-DE" ? de : enUS })}
                  </div>
                </div>

                {(isDailyReport(m) || m.smsId) ? <div className="space-y-3">
                  <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>
                  {m.smsId ? <SmsAlert smsId={m.smsId} smsStatus={m.smsStatus}/> : <span className="text-sm text-muted-foreground">{t("Automatic report. No reply needed.")}</span>}
                  <button disabled={sending === m.id} className="rounded-full border px-3 py-2" onClick={() => answers(m.id, false, true)}>{t("Mark as read")}</button>
                  <NoticeQuestion notice={m} report={isDailyReport(m)} />
                </div> : <>
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-pretty [overflow-wrap:anywhere]">{m.text}</p>
                {m.veraltet && <p className="text-xs text-[color:var(--warn)]">{t("Needs confirmation")}</p>}
                {m.geprueftAt && <p className="text-xs text-muted-foreground">{t("Confirmed by you #2")} {new Date(m.geprueftAt).toLocaleString(locale)}</p>}
                <div className="flex flex-wrap gap-3 text-sm"><button disabled={sending === m.id} onClick={() => confirm(m.id)} className="rounded-full border px-3 py-2">{t("Still relevant")}</button><button disabled={sending === m.id} onClick={() => answers(m.id, true)} className="rounded-full border px-3 py-2">{t("Mark resolved")}</button></div>
                <NoticeQuestion notice={m} />
                {pending.length > 1 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{t("Link duplicate notification")}</summary><div className="mt-2 space-y-2"><p className="text-xs text-muted-foreground">{t("The content will be added to the selected notification, which will stay open.")}</p><select aria-label={t("Merge into {v1}", { v1: m.betreff })} className="w-full rounded-xl border bg-background p-2" value={mergeGoals[m.id] ?? ""} onChange={e => setMergeGoals(v => ({ ...v, [m.id]: e.target.value }))}><option value="">{t("Choose an open notification")}</option>{pending.filter(z => z.id !== m.id && !z.smsId && !isDailyReport(z)).map(z => <option value={z.id} key={z.id}>{z.betreff}</option>)}</select><button disabled={!mergeGoals[m.id] || sending === m.id} onClick={() => summarize(m.id)} className="rounded-full border px-3 py-2 disabled:opacity-40">{t("Merge into selected notification")}</button></div></details>}

                <div className="space-y-2 pt-1">
                  <Textarea
                    value={drafts[m.id] ?? ""}
                    onChange={(e) => setDrafts((v) => ({ ...v, [m.id]: e.target.value }))}
                    placeholder={t("Your reply. One sentence is usually enough.")}
                    className="min-h-[80px] resize-none rounded-2xl border-0 bg-muted/60 text-sm"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => answers(m.id)}
                      disabled={!(drafts[m.id] ?? "").trim() || sending === m.id}
                      className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
                    >
                      {sending === m.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      {t("Reply")}
                    </button>
                  </div>
                </div>
                </>}
              </motion.div>
            ))}
            </AnimatePresence>
          </section>
        )}

        {reports.length > 0 && <DailyReports reports={reports} busy={sending !== null} onRead={(ids) => void readReports(ids)} />}

        {done.length > 0 && (
          <section className="space-y-3">
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">{t("Completed")}</h2>
            {done.map((m) => (
              <details key={m.id} className="card-soft rounded-3xl px-4 opacity-80">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
                  <div className="font-medium flex items-start gap-2 min-w-0">
                    <Check className="w-4 h-4 text-[color:var(--ok)] shrink-0 mt-1" />
                    <span className="text-pretty">{m.betreff}</span>
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {m.erledigtAt
                      ? formatDistanceToNow(new Date(m.erledigtAt), { addSuffix: true, locale: locale === "de-DE" ? de : enUS })
                      : ""}
                  </span>
                </summary>
                <div className="grid gap-3 pb-4">
                {m.report ? <ReportBody facts={m.report} text={m.text} />
                  : <p className="text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>}
                {m.antwort && (
                  <div className="rounded-2xl bg-primary/10 px-3.5 py-2.5 text-sm whitespace-pre-wrap">
                    <span className="text-xs text-muted-foreground block mb-0.5">{m.antwort.startsWith("Zusammengeführt in Meldung #") ? t("Merge") : t("Your reply")}</span>
                    {m.antwort}
                  </div>
                )}
                <NoticeQuestion notice={m} report={isDailyReport(m)} />
                </div>
              </details>
            ))}
          </section>
        )}
      </div>
    </Page>
  );
}
