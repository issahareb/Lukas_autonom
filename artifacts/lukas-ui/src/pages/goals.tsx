// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache as useLanguage } from "@/lib/i18n";
import { useState } from "react";
import {
  useGetGoals,
  useCreateGoal,
  useUpdateGoal,
  useDeleteGoal,
  getGetGoalsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2, CheckCircle2, Target, Clock, AlertCircle, RotateCcw, Search } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Seite as Page, Karte as Card, Chip, Leer, Laedt as Loading, Fehler as Error, staffel as stagger } from "@/components/page";
import { prioritaet as priorityValue, zielstand as goalState } from "@/lib/words";

const PRIO_TON = { high: "schlecht", medium: "warnung", low: "gut" } as const;

const STAND_SYMBOL: Record<string, React.ReactNode> = {
  active: <Clock className="h-4 w-4 text-[color:var(--info)]" />,
  completed: <CheckCircle2 className="h-4 w-4 text-[color:var(--ok)]" />,
  failed: <AlertCircle className="h-4 w-4 text-[color:var(--bad)]" />,
};

const FILTER = ["all", "active", "completed", "failed"];

export default function Goals() {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("high");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [writeError, setWriteError] = useState("");

  const { data: goals = [], isLoading, isError, refetch } = useGetGoals();
  const createGoal = useCreateGoal();
  const updateGoal = useUpdateGoal();
  const deleteGoal = useDeleteGoal();

  const filtered = goals.filter(g => (filter === "all" || g.status === filter) && `${g.title} ${g.description} ${g.progress ?? ""}`.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")));

  const handleCreate = async () => {
    if (!title.trim() || !description.trim()) return;
    setWriteError("");
    try {
    await createGoal.mutateAsync({ data: { title, description, priority } });
    qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
    setOpen(false);
    setTitle("");
    setDescription("");
    } catch { setWriteError(t("Could not save your goal. Your draft is still here.")); }
  };

  const handleStatusChange = async (id: number, status: string) => {
    setWriteError("");
    try {
    await updateGoal.mutateAsync({ id, data: { status } });
    qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
    } catch { setWriteError(t("Could not change goal status.")); }
  };

  const handleDelete = async (id: number) => {
    setWriteError("");
    try {
    await deleteGoal.mutateAsync({ id });
    qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
    } catch { setWriteError(t("Could not delete goal.")); }
  };

  const activeValue = goals.filter((g) => g.status === "active").length;
  const done = goals.filter((g) => g.status === "completed").length;

  return (
    <Page
      breit
      icon={Target}
      titel={t("Goals")}
      unterzeile={t("{v1} active, {v2} completed", { v1: activeValue, v2: done })}
      aktionen={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2 rounded-full">
              <Plus className="h-4 w-4" /> {t("New goal")}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Create goal")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input placeholder={t("What is it about?")} value={title} onChange={(e) => setTitle(e.target.value)} />
              <Textarea
                placeholder={t("What is the goal? Why does it matter?")}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-[100px] text-sm"
              />
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">{t("How important is it?")}</label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">{t("Important")}</SelectItem>
                    <SelectItem value="medium">{t("Medium")}</SelectItem>
                    <SelectItem value="low">{t("Low")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                onClick={handleCreate}
                className="w-full rounded-full"
                disabled={!title.trim() || !description.trim() || createGoal.isPending}
              >
                {t("Set goal")}
              </Button>
              {writeError && <Error text={writeError} />}
            </div>
          </DialogContent>
        </Dialog>
      }
      unterKopf={
        /*
         * Before that, there were four boxes of ALL / ACTIVE / COMPLETED / FAILED — English database
         * values in capital letters. Now, pills in sentence type, and the one you chose is filled
         * instead of bordered.
         */
        <div className="workspace-filters">
          {FILTER.map((s) => {
            const selected = filter === s;
            const count = s === "all" ? goals.length : goals.filter((g) => g.status === s).length;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                aria-pressed={selected}
                className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                  selected
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                {goalState(s, t)}
                <span className="ml-1.5 opacity-60">{count}</span>
              </button>
            );
          })}
          <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Search goals")} placeholder={t("Search for a goal")} value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
      }
    >
      {isLoading && <Loading was={t("Loading goals…")} />}
      {isError && <><Error text={t("Could not load goals.")} /><Button variant="outline" onClick={() => void refetch()}>{t("Reload")}</Button></>}
      {!open && writeError && <Error text={writeError} />}

      <div className="goal-grid">
        {filtered.map((g, idx) => (
          <Card key={g.id} verzoegerung={stagger(idx)} className={`group goal-card goal-card--${g.status}`}>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0">{STAND_SYMBOL[g.status] ?? <Clock className="h-4 w-4" />}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-[1.05rem] font-semibold leading-snug tracking-tight break-words">
                    {g.title}
                  </h2>
                  <Chip ton={PRIO_TON[g.priority as keyof typeof PRIO_TON] ?? "neutral"}>
                    {priorityValue(g.priority, t)}
                  </Chip>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed break-words text-muted-foreground">
                  {g.description}
                </p>

                {g.progress && (
                  <div className="mt-3 rounded-2xl bg-muted/60 px-4 py-3">
                    <p className="text-[11px] text-muted-foreground">{t("Progress #2")}</p>
                    <p className="mt-1 text-sm leading-relaxed break-words">{g.progress}</p>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {g.status === "active" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(g.id, "completed")}
                        className="flex items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-3.5 py-1.5 text-xs text-[color:var(--ok)] transition-colors hover:bg-[var(--ok-soft)]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> {t("Completed")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(g.id, "failed")}
                        className="flex items-center gap-1.5 rounded-full bg-destructive/12 px-3.5 py-1.5 text-xs text-[color:var(--bad)] transition-colors hover:bg-destructive/20"
                      >
                        <AlertCircle className="h-3.5 w-3.5" /> {t("Failed")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(g.id, "active")}
                      className="flex items-center gap-1.5 rounded-full bg-muted/60 px-3.5 py-1.5 text-xs transition-colors hover:bg-muted/60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> {t("Resume")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(g.id)}
                    aria-label={t("Delete goal “{v1}”", { v1: g.title })}
                    /*
                     * There's no hover on the phone — with opacity-0, the button would never be
                     * accessible there, and it's only visible that it hides until it shows.
                     */
                    className="rounded-full p-1.5 text-muted-foreground transition-all hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    {formatDistanceToNow(new Date(g.createdAt), { addSuffix: true, locale: locale === "de-DE" ? de : enUS })}
                  </span>
                </div>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {!isLoading && !isError && filtered.length === 0 && (
        <Leer
          icon={Target}
          titel={search ? t("No matching goals") : filter === "all" ? t("No goals yet") : t("No goals under “{v1}”", { v1: goalState(filter, t) })}
          hinweis={
            filter === "all"
              ? t("A goal tells Lukas what to work on between conversations.")
              : undefined
          }
        />
      )}
    </Page>
  );
}
