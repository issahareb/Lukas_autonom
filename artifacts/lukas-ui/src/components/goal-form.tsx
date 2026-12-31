// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { getGetGoalsQueryKey, useCreateGoal, useGetAgents, useUpdateGoal, type Goal, type GoalPlan } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Error } from "@/components/page";
import { useLanguage } from "@/lib/i18n";
import { dayName, intervalWords, reasonOf } from "@/lib/plan-words";

export type GoalDraft = { goal?: Goal; title?: string; description?: string; plan?: GoalPlan | null; agent?: string | null };
type Kind = "" | GoalPlan["art"];
const HOURS = [60, 120, 240, 360, 720, 1440, 2880];

/** A goal: what it is about, when it is reached, who works on it and how often. Nothing starts before it is saved. */
export function GoalForm({ draft, onClose }: { draft: GoalDraft; onClose: () => void }) {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const { goal } = draft;
  const first = goal ? goal.plan : draft.plan;
  const [title, setTitle] = useState(goal?.title ?? draft.title ?? "");
  const [description, setDescription] = useState(goal ? goal.description === goal.title ? "" : goal.description : draft.description ?? "");
  const [doneWhen, setDoneWhen] = useState(goal?.doneWhen ?? "");
  const [agent, setAgent] = useState(goal?.agent ?? draft.agent ?? "");
  const [kind, setKind] = useState<Kind>(first?.art ?? "");
  const [time, setTime] = useState(first?.zeit ?? "09:00");
  const [days, setDays] = useState<number[]>(first?.tage?.length ? first.tage : [1]);
  const [minutes, setMinutes] = useState(first?.minuten ?? 240);
  const [problem, setProblem] = useState("");
  const agents = useGetAgents();
  const create = useCreateGoal(), update = useUpdateGoal();
  const saving = create.isPending || update.isPending;
  const plan: GoalPlan | null = !kind ? null : kind === "intervall" ? { art: kind, minuten: minutes } : kind === "woechentlich" ? { art: kind, zeit: time, tage: [...days].sort() } : { art: kind, zeit: time };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setProblem("");
    const data = { title: title.trim(), description: description.trim() || title.trim(), doneWhen: doneWhen.trim(), agent: agent || null, plan, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    try {
      if (goal) await update.mutateAsync({ id: goal.id, data }); else await create.mutateAsync({ data: { ...data, start: !plan } });
      void qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
      onClose();
    } catch (error) { setProblem(reasonOf(error, t("Could not save your goal. Your draft is still here."))); }
  };

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="ziel-fenster" onOpenAutoFocus={goal ? event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); } : undefined}>
      <DialogHeader>
        <DialogTitle>{goal ? t("Edit goal") : t("New goal")}</DialogTitle>
        <DialogDescription>{t("Lukas teilt dein Ziel in Abschnitte, gibt sie seinen Helfern und legt sofort los. Was nach außen geht, fragt dich weiterhin zuerst.")}</DialogDescription>
      </DialogHeader>
      <form className="formular" onSubmit={save}>
        <Input autoFocus={!goal} maxLength={4000} aria-label={t("Title")} placeholder={t("What is it about?")} value={title} onChange={e => setTitle(e.target.value)} />
        <Textarea aria-label={t("Description")} placeholder={t("What is the goal? Why does it matter?")} value={description} onChange={e => setDescription(e.target.value)} className="min-h-[96px]" />
        <label>{t("Reached when")}<Input value={doneWhen} onChange={e => setDoneWhen(e.target.value)} placeholder={t("For example: three strategies are compared")} /></label>
        <div className="formular-zeile">
          <label>{t("Who works on it")}
            <select value={agent} onChange={e => setAgent(e.target.value)}>
              <option value="">Lukas</option>
              {(agents.data ?? []).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              {agent && agents.data && !agents.data.some(a => a.id === agent) && <option value={agent}>{agent}</option>}
            </select>
          </label>
          <label>{t("How often")}
            <select value={kind} onChange={e => setKind(e.target.value as Kind)}>
              <option value="">{t("Einmal, sofort")}</option>
              <option value="taeglich">{t("Daily")}</option>
              <option value="werktags">{t("On weekdays")}</option>
              <option value="woechentlich">{t("Weekly")}</option>
              <option value="intervall">{t("In intervals")}</option>
            </select>
          </label>
        </div>
        {kind === "woechentlich" && <fieldset className="formular-tage"><legend className="sr-only">{t("Days")}</legend>
          {[1, 2, 3, 4, 5, 6, 7].map(day => <button key={day} type="button" aria-pressed={days.includes(day)} aria-label={dayName(day, locale)}
            onClick={() => setDays(now => !now.includes(day) ? [...now, day] : now.length > 1 ? now.filter(d => d !== day) : now)}>{dayName(day, locale, "short")}</button>)}
        </fieldset>}
        {kind === "intervall"
          ? <label>{t("Interval")}<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
            {[...new Set([...HOURS, minutes])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{intervalWords(m, t)}</option>)}
          </select></label>
          : kind && <label>{t("Time")}<input type="time" required value={time} onChange={e => setTime(e.target.value)} /></label>}
        {problem && <Error text={problem} />}
        <Button type="submit" className="w-full rounded-full" disabled={!title.trim() || saving}>{goal ? t("Save") : t("Set goal")}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
