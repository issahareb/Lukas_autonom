// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { isDailyReport } from "@/lib/daily-report";
import { useSprache } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { aktualisiereWartet } from "@/hooks/use-pending";
import { Textarea } from "@/components/ui/textarea";
import { Inbox, AlertTriangle, Check, Loader2, Send } from "lucide-react";
import { Seite, Chip, Leer, Laedt, staffel } from "@/components/page";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Meldung = {
  id: number;
  betreff: string;
  text: string;
  dringend: boolean;
  status: "offen" | "erledigt";
  antwort: string | null;
  createdAt: string;
  erledigtAt: string | null;
  geprueftAt?: string | null;
  veraltet?: boolean;
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/*
 * What Luke needs from the operator. Consciously, a page of his own and no chat history: a message
 * has a state. It's OPEN until the operator responds — and that's what you want to see without
 * searching. In the chat, it would go down between messages. The answer is obligatory and not
 * decorative: it goes back to Lukas and is the reason why he can continue working again, so the
 * field is right on the open message and not behind a click.
 */
export default function Meldungen() {
  const { t, locale } = useSprache();
  const [rows, setRows] = useState<Meldung[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [entwuerfe, setEntwuerfe] = useState<Record<number, string>>({});
  const [mergeZiele, setMergeZiele] = useState<Record<number, string>>({});
  const [fehler, setFehler] = useState("");
  const [alteZeigen, setAlteZeigen] = useState(false);
  const [sendet, setSendet] = useState<number | null>(null);

  const laden = useCallback(() => {
    fetch(`${BASE}/api/lukas/meldungen`, { headers: authHeaders() })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d: Meldung[]) => { setRows(Array.isArray(d) ? d : []); setFehler(""); })
      .catch(() => setFehler(t("Could not refresh notifications.")))
      .finally(() => setLaedt(false));
  }, []);

  useEffect(() => {
    laden();
    // He also reports while you look — every 30 seconds.
    const t = setInterval(laden, 30000);
    return () => clearInterval(t);
  }, [laden]);

  const antworten = async (id: number, erledigen = false, report = false) => {
    const antwort = erledigen ? t("Marked as resolved.") : (entwuerfe[id] ?? "").trim();
    if (!report && !antwort) return;
    setSendet(id);
    try {
      const response = await fetch(`${BASE}/api/lukas/meldungen/${id}/${report ? "read" : "antwort"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: report ? undefined : JSON.stringify({ antwort }),
      });
      if (!response.ok) throw new Error();
      setEntwuerfe((v) => ({ ...v, [id]: "" }));
      laden();
      void aktualisiereWartet();
    } catch { setFehler(t("Could not save your reply. Your draft is still here.")); } finally {
      setSendet(null);
    }
  };

  const bestaetigen = async (id: number) => {
    setSendet(id);
    try {
      const r = await fetch(`${BASE}/api/lukas/meldungen/${id}/bestaetigen`, {method: "POST", headers: authHeaders()});
      if (!r.ok) throw new Error();
      laden();
      void aktualisiereWartet();
    } catch { setFehler(t("Could not acknowledge the notification.")); }
    finally { setSendet(null); }
  };
  const zusammenfassen = async (id: number) => {
    setSendet(id);
    try {
      const r = await fetch(`${BASE}/api/lukas/meldungen/${id}/zusammenfassen`, { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ zielId: Number(mergeZiele[id]) }) });
      if (!r.ok) throw new Error();
      laden();
      void aktualisiereWartet();
    } catch { setFehler(t("Could not merge notifications.")); }
    finally { setSendet(null); }
  };
  const offen = rows.filter((m) => m.status === "offen");
  const alt = offen.filter(m => m.veraltet);
  const sichtbar = offen.filter(m => !m.veraltet || alteZeigen);
  const erledigt = rows.filter((m) => m.status !== "offen");

  return (
    <Seite
      icon={Inbox}
      titel={t("Notifications")}
      unterzeile={t("What Lukas needs from you to continue.")}
      aktionen={
        <Chip ton={offen.length > 0 ? "warnung" : "neutral"}>
          {offen.length > 0 ? t("{v1} pending", { v1: offen.length }) : t("nothing pending")}
        </Chip>
      }
    >
      <div className="space-y-9">
        {laedt && <Laedt />}
        {fehler && <p role="alert" className="text-sm text-[color:var(--warn)]">{fehler}</p>}
        {alt.length > 0 && <div className="card-soft rounded-3xl p-4 text-sm space-y-2"><p>{alt.length} {t("older notification(s) awaiting confirmation. They stay open until reviewed. Their current impact is unknown.")}</p><button onClick={() => setAlteZeigen(v => !v)} className="underline">{alteZeigen ? t("Collapse older notifications") : t("Review older notifications")}</button></div>}

        {!laedt && !fehler && rows.length === 0 && (
          <Leer
            icon={Inbox}
            titel={t("No notifications from Lukas yet")}
            hinweis={t("Requests for decisions, access or answers will appear here.")}
          />
        )}

        {offen.length > 0 && (
          <section className="space-y-3">
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">
              {t("Waiting for you (")}{offen.length})
            </h2>
            <AnimatePresence initial={false}>
            {sichtbar.map((m, i) => (
              <motion.div
                key={m.id}
                layout
                exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                className={`card-soft rise space-y-3 rounded-3xl p-5 ${
                  m.dringend ? "ring-1 ring-[color:var(--warn-line)]" : ""
                }`}
                style={{ animationDelay: `${staffel(i)}ms` }}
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

                {isDailyReport(m) ? <div className="space-y-3">
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{m.text}</p>
                  <p className="text-sm text-muted-foreground">{t("Automatic report. No reply needed.")}</p>
                  <button disabled={sendet === m.id} className="rounded-full border px-3 py-2" onClick={() => antworten(m.id, false, true)}>{t("Mark as read")}</button>
                </div> : <>
                {m.veraltet && <p className="text-xs text-[color:var(--warn)]">{t("Needs confirmation")}</p>}
                {m.geprueftAt && <p className="text-xs text-muted-foreground">{t("Confirmed by you #2")} {new Date(m.geprueftAt).toLocaleString(locale)}</p>}
                <div className="flex flex-wrap gap-3 text-sm"><button disabled={sendet === m.id} onClick={() => bestaetigen(m.id)} className="rounded-full border px-3 py-2">{t("Still relevant")}</button><button disabled={sendet === m.id} onClick={() => antworten(m.id, true)} className="rounded-full border px-3 py-2">{t("Mark resolved")}</button></div>
                {offen.length > 1 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{t("Link duplicate notification")}</summary><div className="mt-2 space-y-2"><p className="text-xs text-muted-foreground">{t("The content will be added to the selected notification, which will stay open.")}</p><select aria-label={t("Merge into {v1}", { v1: m.betreff })} className="w-full rounded-xl border bg-background p-2" value={mergeZiele[m.id] ?? ""} onChange={e => setMergeZiele(v => ({ ...v, [m.id]: e.target.value }))}><option value="">{t("Choose an open notification")}</option>{offen.filter(z => z.id !== m.id).map(z => <option value={z.id} key={z.id}>{z.betreff}</option>)}</select><button disabled={!mergeZiele[m.id] || sendet === m.id} onClick={() => zusammenfassen(m.id)} className="rounded-full border px-3 py-2 disabled:opacity-40">{t("Merge into selected notification")}</button></div></details>}
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-pretty">{m.text}</p>

                <div className="space-y-2 pt-1">
                  <Textarea
                    value={entwuerfe[m.id] ?? ""}
                    onChange={(e) => setEntwuerfe((v) => ({ ...v, [m.id]: e.target.value }))}
                    placeholder={t("Your reply. One sentence is usually enough.")}
                    className="min-h-[80px] resize-none rounded-2xl border-0 bg-muted/60 text-sm"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => antworten(m.id)}
                      disabled={!(entwuerfe[m.id] ?? "").trim() || sendet === m.id}
                      className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
                    >
                      {sendet === m.id ? (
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

        {erledigt.length > 0 && (
          <section className="space-y-3">
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">{t("Completed")}</h2>
            {erledigt.map((m) => (
              <div key={m.id} className="card-soft space-y-2 rounded-3xl p-4 opacity-80">
                <div className="flex items-start justify-between gap-3">
                  <div className="font-medium flex items-start gap-2 min-w-0">
                    <Check className="w-4 h-4 text-[color:var(--ok)] shrink-0 mt-1" />
                    <span className="text-pretty">{m.betreff}</span>
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {m.erledigtAt
                      ? formatDistanceToNow(new Date(m.erledigtAt), { addSuffix: true, locale: locale === "de-DE" ? de : enUS })
                      : ""}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap">{m.text}</p>
                {m.antwort && (
                  <div className="rounded-2xl bg-primary/10 px-3.5 py-2.5 text-sm whitespace-pre-wrap">
                    <span className="text-xs text-muted-foreground block mb-0.5">{m.antwort.startsWith("Zusammengeführt in Meldung #") ? t("Merge") : t("Your reply")}</span>
                    {m.antwort}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </Seite>
  );
}
