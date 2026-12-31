// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./goals.css";
import { useState } from "react";
import { Binoculars, ChevronDown, LineChart, Pause, Pencil, Play, Plus, RotateCcw, Search, Trash2, Zap } from "lucide-react";
import {
  getGetGoalReportsQueryKey, getGetGoalsQueryKey, useDeleteGoal, useGetAgents, useGetGoalReports, useGetGoals, useRunGoal, useUpdateGoal,
  type Goal, type GoalPlan, type GoalUpdate,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ChatContent } from "@/components/chat-content";
import { GoalForm, type GoalDraft } from "@/components/goal-form";
import { Page, EmptyState, Loading, Error } from "@/components/page";
import { chatTime } from "@/lib/chat-time";
import { useLanguage } from "@/lib/i18n";
import { planWords, reasonOf } from "@/lib/plan-words";

const FINISHED = ["completed", "failed", "abandoned"];
const finished = (goal: Goal) => FINISHED.includes(goal.status);
/** Somebody says it is reached and waits for the person. */
export const needsDecision = (goal: Goal) => goal.status === "paused" && !!goal.evidence;
const rank = (goal: Goal) => needsDecision(goal) ? 0 : goal.running ? 1 : goal.status === "active" ? 2 : 3;

export default function Goals() {
  const { t, locale } = useLanguage();
  const [draft, setDraft] = useState<GoalDraft | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const { data = [], isLoading, isError, refetch } = useGetGoals({ query: {
    queryKey: getGetGoalsQueryKey(),
    // While somebody works on a goal the page follows, otherwise it is enough to look now and then.
    refetchInterval: query => query.state.data?.some(goal => goal.running) ? 4000 : 60_000,
  } });
  const agents = useGetAgents();
  const nameOf = (agent: string | null) => agent ? agents.data?.find(a => a.id === agent)?.name ?? agent : "Lukas";
  const wanted = search.trim().toLocaleLowerCase(locale);
  const goals = data.filter(g => `${g.title} ${g.description} ${g.progress ?? ""}`.toLocaleLowerCase(locale).includes(wanted));
  const current = goals.filter(g => !finished(g)).sort((a, b) => rank(a) - rank(b)), done = goals.filter(finished);
  const row = (goal: Goal) => <GoalRow key={goal.id} goal={goal} who={nameOf(goal.agent)} open={open === goal.id}
    onToggle={() => setOpen(now => now === goal.id ? null : goal.id)} onEdit={() => setDraft({ goal })} />;
  const ideas: { icon: typeof LineChart; title: string; description: string; plan: GoalPlan }[] = [
    { icon: LineChart, title: t("Test trading strategies"), description: t("Simulate strategies with past prices and check honestly whether they pay off. No real trades."), plan: { art: "taeglich", zeit: "08:00" } },
    { icon: Binoculars, title: t("Watch the competition"), description: t("Watch how companies like ours advertise, and report what is new and what we can learn from it."), plan: { art: "woechentlich", zeit: "09:00", tage: [1] } },
  ];

  return <Page
    titel={t("Goals")}
    unterzeile={data.length ? t("{v1} active, {v2} completed", { v1: data.filter(g => g.status === "active").length, v2: data.filter(g => g.status === "completed").length }) : undefined}
    aktionen={<Button className="gap-2 rounded-full" onClick={() => setDraft({})}><Plus className="h-4 w-4" /> {t("New goal")}</Button>}
    unterKopf={data.length > 5 ? <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Search goals")} placeholder={t("Search for a goal")} value={search} onChange={e => setSearch(e.target.value)} /></label> : undefined}
  >
    {draft && <GoalForm draft={draft} onClose={() => setDraft(null)} />}
    {isLoading && <Loading was={t("Loading goals…")} />}
    {isError && <><Error text={t("Could not load goals.")} /><Button variant="outline" onClick={() => void refetch()}>{t("Reload")}</Button></>}
    {current.length > 0 && <ul className="ziele">{current.map(row)}</ul>}
    {done.length > 0 && <details className="ziele-fertig" open={current.length === 0 || undefined}>
      <summary>{t("Finished ({n})", { n: done.length })}</summary>
      <ul className="ziele">{done.map(row)}</ul>
    </details>}
    {!isLoading && !isError && goals.length === 0 && (search
      ? <EmptyState titel={t("No matching goals")} />
      : <>
        <EmptyState titel={t("No goals yet")} hinweis={t("Give Lukas a goal and a rhythm. He or one of your agents keeps working on it, and every report waits here.")} />
        <div className="ziel-ideen">{ideas.map(({ icon: Icon, ...idea }) => <button key={idea.title} type="button" onClick={() => setDraft(idea)}>
          <i aria-hidden="true"><Icon size={19} /></i><span><strong>{idea.title}</strong><small>{planWords(idea.plan, t, locale)}</small></span>
        </button>)}</div>
      </>)}
  </Page>;
}

function GoalRow({ goal, who, open, onToggle, onEdit }: { goal: Goal; who: string; open: boolean; onToggle: () => void; onEdit: () => void }) {
  const { t, locale } = useLanguage();
  const decision = needsDecision(goal);
  const state = goal.running ? t("Working") : decision ? t("Reached?") : { active: t("Active"), paused: t("Paused"), completed: t("Completed"), failed: t("Failed"), abandoned: t("Set aside") }[goal.status] ?? goal.status;
  return <li className="ziel" data-open={open || undefined}>
    <button type="button" className="ziel-kopf" aria-expanded={open} onClick={onToggle}>
      <span className="ziel-worte">
        <strong>{goal.title}</strong>
        {goal.progress && !open && <span>{goal.progress}</span>}
        <small><em data-ton={decision ? "frage" : goal.running || goal.status === "active" ? "an" : "aus"}>{goal.running && <i className="chat-puls" aria-hidden="true" />}{state}</em>
          {[who, goal.plan && planWords(goal.plan, t, locale)].filter(Boolean).join(" · ")}</small>
      </span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && <GoalDetail goal={goal} onEdit={onEdit} />}
  </li>;
}

function GoalDetail({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  const update = useUpdateGoal(), remove = useDeleteGoal(), run = useRunGoal();
  const reports = useGetGoalReports(goal.id, { query: { queryKey: [...getGetGoalReportsQueryKey(goal.id), goal.lastRun, goal.running] } });
  const busy = update.isPending || remove.isPending || run.isPending;
  const attempt = async (work: () => Promise<unknown>, otherwise: string) => {
    setProblem("");
    try { await work(); } catch (error) { setProblem(reasonOf(error, otherwise)); }
    await qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
  };
  const change = (data: GoalUpdate) => void attempt(() => update.mutateAsync({ id: goal.id, data }), t("Could not change goal status."));
  const at = (iso: string) => new Date(iso).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return <div className="ziel-inhalt">
    {needsDecision(goal) && <div className="ziel-frage">
      <strong>{t("Is this goal reached?")}</strong><p>{goal.evidence}</p>
      <div><button type="button" className="ziel-ja" disabled={busy} onClick={() => change({ status: "completed" })}>{t("Yes, it is reached")}</button>
        <button type="button" disabled={busy} onClick={() => change({ status: "active" })}>{t("Keep working")}</button></div>
    </div>}
    {goal.description && goal.description !== goal.title && <p>{goal.description}</p>}
    <dl>
      {goal.doneWhen && <div><dt>{t("Reached when")}</dt><dd>{goal.doneWhen}</dd></div>}
      {goal.progress && <div><dt>{t("Progress #2")}</dt><dd>{goal.progress}</dd></div>}
      {goal.nextRun && goal.status === "active" && <div><dt>{t("Next time")}</dt><dd>{at(goal.nextRun)}</dd></div>}
    </dl>
    <div className="ziel-knoepfe">
      {!finished(goal) && <button type="button" disabled={busy || goal.running} onClick={() => void attempt(() => run.mutateAsync({ id: goal.id }), t("Could not start. Please try again."))}><Zap size={15} />{goal.running ? t("Working …") : t("Work on it now")}</button>}
      {goal.status === "active" && <button type="button" disabled={busy} onClick={() => change({ status: "paused" })}><Pause size={15} />{t("Pause")}</button>}
      {goal.status === "paused" && !goal.evidence && <button type="button" disabled={busy} onClick={() => change({ status: "active" })}><Play size={15} />{t("Resume")}</button>}
      {!finished(goal) && !needsDecision(goal) && <button type="button" disabled={busy} onClick={() => change({ status: "completed" })}>{t("Mark as reached")}</button>}
      {finished(goal) && <button type="button" disabled={busy} onClick={() => change({ status: "active" })}><RotateCcw size={15} />{t("Resume")}</button>}
      <button type="button" disabled={busy} onClick={onEdit}><Pencil size={15} />{t("Edit")}</button>
      {sure
        ? <button type="button" className="ziel-weg" disabled={busy} onClick={() => void attempt(() => remove.mutateAsync({ id: goal.id }), t("Could not delete goal."))}>{t("Really delete")}</button>
        : <button type="button" disabled={busy} onClick={() => setSure(true)} aria-label={t("Delete goal “{v1}”", { v1: goal.title })}><Trash2 size={15} /></button>}
    </div>
    {problem && <Error text={problem} />}
    <section aria-label={t("Reports")} className="ziel-berichte">
      <h3>{t("Reports")}</h3>
      {reports.isError ? <p>{t("Could not load the reports.")}</p> : reports.data?.length === 0 && <p>{t("Nobody has worked on it yet.")}</p>}
      {reports.data?.map((report, i) => <details key={report.id} open={i === 0 || undefined} data-status={report.status}>
        <summary><span>{chatTime(report.createdAt)}</span>{report.status !== "ok" && <em>{t("Did not work")}</em>}</summary>
        <div><ChatContent text={report.text} /></div>
      </details>)}
    </section>
  </div>;
}
