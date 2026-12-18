// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache } from "@/lib/i18n";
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
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";
import { prioritaet, zielstand } from "@/lib/worte";

const PRIO_TON = { high: "schlecht", medium: "warnung", low: "gut" } as const;

const STAND_SYMBOL: Record<string, React.ReactNode> = {
  active: <Clock className="h-4 w-4 text-[color:var(--info)]" />,
  completed: <CheckCircle2 className="h-4 w-4 text-[color:var(--ok)]" />,
  failed: <AlertCircle className="h-4 w-4 text-[color:var(--bad)]" />,
};

const FILTER = ["all", "active", "completed", "failed"];

export default function Goals() {
  const { t, locale } = useSprache();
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
    } catch { setWriteError(t("Das Ziel konnte nicht gespeichert werden. Dein Entwurf bleibt erhalten.")); }
  };

  const handleStatusChange = async (id: number, status: string) => {
    setWriteError("");
    try {
    await updateGoal.mutateAsync({ id, data: { status } });
    qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
    } catch { setWriteError(t("Der Zielstatus konnte nicht geändert werden.")); }
  };

  const handleDelete = async (id: number) => {
    setWriteError("");
    try {
    await deleteGoal.mutateAsync({ id });
    qc.invalidateQueries({ queryKey: getGetGoalsQueryKey() });
    } catch { setWriteError(t("Das Ziel konnte nicht gelöscht werden.")); }
  };

  const aktiv = goals.filter((g) => g.status === "active").length;
  const erledigt = goals.filter((g) => g.status === "completed").length;

  return (
    <Seite
      breit
      icon={Target}
      titel={t("Ziele")}
      unterzeile={t("{v1} aktiv, {v2} erledigt", { v1: aktiv, v2: erledigt })}
      aktionen={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2 rounded-full">
              <Plus className="h-4 w-4" /> {t("Neues Ziel")}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Ziel anlegen")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input placeholder={t("Worum geht es?")} value={title} onChange={(e) => setTitle(e.target.value)} />
              <Textarea
                placeholder={t("Was genau ist das Ziel? Warum ist es wichtig?")}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-[100px] text-sm"
              />
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">{t("Wie wichtig?")}</label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">{t("Wichtig")}</SelectItem>
                    <SelectItem value="medium">{t("Mittel")}</SelectItem>
                    <SelectItem value="low">{t("Nebenbei")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                onClick={handleCreate}
                className="w-full rounded-full"
                disabled={!title.trim() || !description.trim() || createGoal.isPending}
              >
                {t("Ziel setzen")}
              </Button>
              {writeError && <Fehler text={writeError} />}
            </div>
          </DialogContent>
        </Dialog>
      }
      unterKopf={
        /*
         * Vorher standen hier vier umrandete Kaesten mit ALL / ACTIVE /
         * COMPLETED / FAILED — englische Datenbankwerte in Grossbuchstaben.
         * Jetzt Pillen in Satzschrift, und der gewaehlte ist gefuellt statt
         * umrandet.
         */
        <div className="workspace-filters">
          {FILTER.map((s) => {
            const gewaehlt = filter === s;
            const anzahl = s === "all" ? goals.length : goals.filter((g) => g.status === s).length;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                aria-pressed={gewaehlt}
                className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                  gewaehlt
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                {zielstand(s, t)}
                <span className="ml-1.5 opacity-60">{anzahl}</span>
              </button>
            );
          })}
          <label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Ziele suchen")} placeholder={t("Ziel suchen")} value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
      }
    >
      {isLoading && <Laedt was={t("Ziele werden geladen…")} />}
      {isError && <><Fehler text={t("Die Ziele konnten nicht geladen werden.")} /><Button variant="outline" onClick={() => void refetch()}>{t("Erneut laden")}</Button></>}
      {!open && writeError && <Fehler text={writeError} />}

      <div className="goal-grid">
        {filtered.map((g, idx) => (
          <Karte key={g.id} verzoegerung={staffel(idx)} className={`group goal-card goal-card--${g.status}`}>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0">{STAND_SYMBOL[g.status] ?? <Clock className="h-4 w-4" />}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-[1.05rem] font-semibold leading-snug tracking-tight break-words">
                    {g.title}
                  </h2>
                  <Chip ton={PRIO_TON[g.priority as keyof typeof PRIO_TON] ?? "neutral"}>
                    {prioritaet(g.priority, t)}
                  </Chip>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed break-words text-muted-foreground">
                  {g.description}
                </p>

                {g.progress && (
                  <div className="mt-3 rounded-2xl bg-muted/60 px-4 py-3">
                    <p className="text-[11px] text-muted-foreground">{t("Wie weit er ist")}</p>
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
                        <CheckCircle2 className="h-3.5 w-3.5" /> {t("Erledigt")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(g.id, "failed")}
                        className="flex items-center gap-1.5 rounded-full bg-destructive/12 px-3.5 py-1.5 text-xs text-[color:var(--bad)] transition-colors hover:bg-destructive/20"
                      >
                        <AlertCircle className="h-3.5 w-3.5" /> {t("Gescheitert")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(g.id, "active")}
                      className="flex items-center gap-1.5 rounded-full bg-muted/60 px-3.5 py-1.5 text-xs transition-colors hover:bg-muted/60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> {t("Wieder aufnehmen")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(g.id)}
                    aria-label={t("Ziel „{v1}“ löschen", { v1: g.title })}
                    /*
                     * Auf dem Handy gibt es kein Hover — mit opacity-0 waere
                     * der Knopf dort nie erreichbar. Sichtbar, und erst ab sm
                     * versteckt er sich bis zum Zeigen.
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
          </Karte>
        ))}
      </div>

      {!isLoading && !isError && filtered.length === 0 && (
        <Leer
          icon={Target}
          titel={search ? t("Keine passenden Ziele") : filter === "all" ? t("Noch keine Ziele") : t("Nichts unter „{v1}“", { v1: zielstand(filter, t) })}
          hinweis={
            filter === "all"
              ? t("Ein Ziel sagt Lukas, woran er zwischen euren Gesprächen arbeiten soll.")
              : undefined
          }
        />
      )}
    </Seite>
  );
}
