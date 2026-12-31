// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./daily-reports.css";
import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ReportFacts } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { NoticeQuestion } from "@/components/notice-question";
import { useLanguage } from "@/lib/i18n";

export type DailyReport = { id: number; betreff: string; text: string; report: ReportFacts };

type Say = ReturnType<typeof useLanguage>["t"];

/** The day in one line: what needs a look, otherwise what happened. */
export function reportLine(facts: ReportFacts, t: Say) {
  if (facts.toCheck > 0) return facts.toCheck === 1 ? t("1 point to look at") : t("{n} points to look at", { n: facts.toCheck });
  const calls = facts.callsIn + facts.callsOut;
  const parts = [
    facts.chats && (facts.chats === 1 ? t("1 website answer") : t("{n} website answers", { n: facts.chats })),
    calls && (calls === 1 ? t("1 phone call") : t("{n} phone calls", { n: calls })),
    facts.actions && (facts.actions === 1 ? t("1 action") : t("{n} actions", { n: facts.actions })),
  ].filter(Boolean);
  return parts.slice(0, 2).join(" · ") || t("Quiet day");
}

/** First what needs a look, then the numbers, and the stored text for whoever wants all of it. */
export function ReportBody({ facts, text }: { facts: ReportFacts; text: string }) {
  const { t, locale } = useLanguage();
  const numbers: [string, number][] = [
    [t("Website answers"), facts.chats], [t("Calls #2"), facts.callsIn + facts.callsOut], [t("Phone inquiries"), facts.requests],
    [t("Actions outside"), facts.actions], [t("Decisions"), facts.approvals], [t("Model calls"), facts.modelCalls],
  ];
  return <>
    {facts.notes.length > 0 && <div className="bericht-punkte">{facts.notes.map((note, place) => <p key={place}>{note}</p>)}</div>}
    <dl className="bericht-zahlen">
      {numbers.map(([name, value]) => <div key={name}><dt>{name}</dt><dd className={value ? undefined : "null"}>{value.toLocaleString(locale)}</dd></div>)}
    </dl>
    <details className="bericht-text"><summary>{t("Full text")}</summary><p>{text}</p></details>
  </>;
}

/** All unread daily reports in one card, a line per day. */
export function DailyReports({ reports, busy, onRead }: { reports: DailyReport[]; busy: boolean; onRead: (ids: number[]) => void }) {
  const { t, locale } = useLanguage();
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const base = useId();
  // What counts as open stands on top.
  const sorted = [...reports].sort((a, b) => Number(b.report.toSettle > 0) - Number(a.report.toSettle > 0) || b.report.day.localeCompare(a.report.day));
  // A day with something to look at is never folded away.
  const shown = all || sorted.length <= 4 ? sorted : sorted.filter((item, place) => place < 3 || item.report.toCheck > 0);
  const day = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "long" });
  return (
    <section className="berichte card-soft" aria-labelledby={`${base}-titel`}>
      <header>
        <h2 id={`${base}-titel`}>{t("Daily reports")}</h2>
        <button type="button" disabled={busy} onClick={() => onRead(sorted.map(item => item.id))}>{t("Mark all as read")}</button>
      </header>
      {shown.map(item => {
        const isOpen = open === item.id;
        return (
          <article key={item.id} className={`bericht ${item.report.toCheck ? "bericht--ansehen" : ""}`}>
            <button type="button" aria-expanded={isOpen} aria-controls={`${base}-${item.id}`} onClick={() => setOpen(isOpen ? null : item.id)}>
              <span><strong>{day(item.report.day)}</strong><small>{reportLine(item.report, t)}</small></span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            <div id={`${base}-${item.id}`} hidden={!isOpen}>
              {isOpen && <div className="bericht-inhalt">
                <ReportBody facts={item.report} text={item.text} />
                <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={busy} onClick={() => onRead([item.id])}>{t("Mark as read")}</Button>
                <NoticeQuestion notice={item} report />
              </div>}
            </div>
          </article>
        );
      })}
      {shown.length < sorted.length && <button type="button" className="berichte-mehr" onClick={() => setAll(true)}>{t("Show {n} more", { n: sorted.length - shown.length })}</button>}
    </section>
  );
}
