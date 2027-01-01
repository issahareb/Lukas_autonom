// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import {
  type Memory as StoredMemory,
  useGetLukasStatus,
  useGetMemories,
  useCreateMemory,
  useDeleteMemory,
  getGetMemoriesQueryKey,
  getGetLukasStatusQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2, Search, Brain, Star } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Page, Card, Chip, EmptyState, Loading, Error, stagger } from "@/components/page";
import { ReplyCorrections } from "@/components/reply-corrections";
import { useLanguage } from "@/lib/i18n";

const CATEGORIES = ["personal", "preference", "goal", "project", "finance", "gaming", "health", "learning", "trading", "work", "other"];

// Only the visual labels depend on the language. All category IDs stay on the wire.
const TON: Record<string, "gut" | "warnung" | "schlecht" | "info" | "akzent" | "neutral"> = {
  personal: "info",
  preference: "akzent",
  goal: "gut",
  project: "warnung",
  finance: "warnung",
  gaming: "schlecht",
  health: "gut",
  learning: "info",
  trading: "gut",
  work: "akzent",
};

function validMemory(row: unknown): row is StoredMemory {
  if (!row || typeof row !== "object") return false;
  const r = row as Partial<StoredMemory>;
  return Number.isSafeInteger(r.id) && r.id! > 0 && typeof r.content === "string"
    && typeof r.category === "string" && Number.isInteger(r.importance)
    && Array.isArray(r.tags) && r.tags.every(tag => typeof tag === "string")
    && typeof r.createdAt === "string" && Number.isFinite(Date.parse(r.createdAt));
}

function preview(content: string): string {
  const end = /[\uD800-\uDBFF]/.test(content[399]) ? 399 : 400;
  return content.slice(0, end) + "…";
}

export default function Memory() {
  const { t, sprache: language } = useLanguage();
  const dateLocale = language === "de" ? de : enUS;
  const categoryLabel = (category: string) => {
    switch (category) {
      case "personal": return t("personal");
      case "preference": return t("Preference");
      case "goal": return t("Goal");
      case "project": return t("Project");
      case "finance": return t("Finance");
      case "gaming": return "Gaming";
      case "health": return t("Health");
      case "learning": return t("Learning");
      case "trading": return "Trading";
      case "work": return t("Work");
      case "conversation": return t("Conversation");
      case "other": return t("Other #2");
      default: return category;
    }
  };
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const labels = new Map([
    ["personal", t("Personal facts")], ["project", t("Project context")],
    ["document", t("Documents")], ["conversation", t("Conversation archive")],
    ["diary", t("Journal")], ["company", t("Company knowledge")],
    ["working", t("Working memory")], ["unsorted", t("Unsorted")], ["all", t("All spaces")],
  ]);
  const [space, setSpace] = useState("personal");
  const [goal, setGoal] = useState<number>();
  const [cursors, setCursors] = useState<number[]>([]);
  const [category, setCategory] = useState("all");
  const chooseSpace = (value: string, linked?: number) => {
    setCursors([]); setCategory("all"); setSpace(value); setGoal(linked); setSearch("");
  };
  const [open, setOpen] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newCat, setNewCat] = useState("personal");
  const [newImportance, setNewImportance] = useState("5");
  const [newTags, setNewTags] = useState("");
  const [writeError, setWriteError] = useState<"save" | "delete" | "unconfirmed" | null>(null);
  const saving = useRef(false);
  const deleting = useRef(false);
  const revision = useRef(0);
  const validImportance = /^(?:[1-9]|10)$/.test(newImportance);
  const saveError = writeError === "unconfirmed"
    ? t("Save unconfirmed. Your draft is still here. Check the list before saving again.")
    : writeError === "save" ? t("Could not save this memory. Your draft is still here.") : "";

  // Server-side selection happens before pagination. "All" also exposes old versions.
  const { data: result, isLoading, isError: readError, refetch } = useGetMemories({
    space, goal, before: cursors.at(-1), search: search || undefined,
    category: category === "all" ? undefined : category,
    limit: 100,
  });

  const response = result === undefined && (isLoading || readError) ? [] : result;
  const memories = Array.isArray(response) ? response.filter(validMemory) : [];
  const isError = readError || !Array.isArray(response) || response.length !== memories.length;

  // The status count includes stored items beyond the first page.
  const { data: overview } = useGetLukasStatus();
  const total = overview?.memoriesCount;

  const createMemory = useCreateMemory();
  const deleteMemory = useDeleteMemory();

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getGetMemoriesQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetLukasStatusQueryKey() });
  };

  const handleCreate = async () => {
    if (!newContent.trim() || !validImportance || saving.current) return;
    saving.current = true;
    setWriteError(null);
    const sentAt = revision.current;
    const data = {
      content: newContent,
      category: newCat,
      importance: Number(newImportance),
      tags: newTags.split(",").map(tag => tag.trim()).filter(Boolean),
    };
    try {
      const row = await createMemory.mutateAsync({ data });
      refresh();
      if (!validMemory(row) || row.content !== data.content || row.category !== data.category ||
          row.importance !== data.importance || JSON.stringify(row.tags) !== JSON.stringify(data.tags)) {
        setWriteError("unconfirmed");
        return;
      }
      // A late confirmation only clears the draft that was actually sent.
      if (revision.current === sentAt) {
        if (row.contextSpace && labels.has(row.contextSpace)) chooseSpace(row.contextSpace);
        setOpen(false);
        setNewContent("");
        setNewTags("");
      }
    } catch {
      setWriteError("save");
    } finally {
      saving.current = false;
    }
  };

  const handleDelete = async (id: number) => {
    if (deleting.current) return;
    deleting.current = true;
    setWriteError(null);
    try {
      await deleteMemory.mutateAsync({ id });
      refresh();
    } catch {
      setWriteError("delete");
    } finally {
      deleting.current = false;
    }
  };

  return (
    <Page
      titel={t("Memory")}
      breit
      unterzeile={
        total !== undefined && Number.isSafeInteger(total) && total >= memories.length
          ? t("{n} of {gesamt} loaded", { n: memories.length, gesamt: total })
          : t("{n} loaded", { n: memories.length })
      }
      aktionen={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2 rounded-full">
              <Plus className="h-4 w-4" /> {t("New memory")}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Save a memory")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Textarea
                aria-label={t("What should Lukas remember?")}
                placeholder={t("What should Lukas remember?")}
                value={newContent}
                onChange={(e) => { revision.current++; setNewContent(e.target.value); }}
                className="min-h-[100px] text-sm"
              />
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Category")}</label>
                  <Select value={newCat} onValueChange={value => { revision.current++; setNewCat(value); }}>
                    <SelectTrigger aria-label={t("Category")}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Importance (1–10)")}</label>
                  <Input type="number" min="1" step="1" aria-invalid={!validImportance} aria-label={t("Importance (1–10)")} max="10" value={newImportance} onChange={(e) => { revision.current++; setNewImportance(e.target.value); }} />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">{t("Tags (separated by commas)")}</label>
                <Input aria-label={t("Tags (separated by commas)")} placeholder={t("ai, project, important")} value={newTags} onChange={(e) => { revision.current++; setNewTags(e.target.value); }} className="text-sm" />
              </div>
              <Button onClick={handleCreate} className="w-full rounded-full" disabled={!validImportance || !newContent.trim() || createMemory.isPending}>
                {t("Save")}
              </Button>
              {!validImportance && <Error text={t("Choose a whole number from 1 to 10.")} />}
              {saveError && <Error text={saveError} />}
            </div>
          </DialogContent>
        </Dialog>
      }
      unterKopf={
        <div className="flex flex-col gap-3 sm:flex-row">
          <Select value={space} onValueChange={value => chooseSpace(value)}>
            <SelectTrigger aria-label={t("Storage area")} className="h-11 w-full rounded-full border-0 bg-muted/60 px-5 text-sm sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from(labels, ([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => { setCursors([]); setSearch(e.target.value); }}
              placeholder={t("Search memories…")}
              aria-label={t("Search memories")}
              className="h-11 w-full rounded-full bg-muted/60 pl-11 pr-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
            />
          </div>
          <Select value={category} onValueChange={value => { setCursors([]); setCategory(value); }}>
            <SelectTrigger aria-label={t("Filter by category")} className="h-11 w-full rounded-full border-0 bg-muted/60 px-5 text-sm sm:w-52">
              <SelectValue placeholder={t("Category")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("All")}</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
    >
      {space === "personal" && <ReplyCorrections />}
      {space === "working" && <p className="text-sm text-muted-foreground">{t("These notes apply only to the related task.")}</p>}
      {goal && <Button variant="outline" onClick={() => chooseSpace("all")}>{t("Goal #{id}", { id: goal })} ×</Button>}
      {cursors.length > 0 && <Button variant="outline" onClick={() => setCursors(c => c.slice(0,-1))}>{t("Back")}</Button>}
      {isLoading && <Loading was={t("Loading memories…")} />}
      {isError && <><Error text={t("Could not load all memories.")} /><Button variant="outline" onClick={() => void refetch()}>{t("Reload")}</Button></>}
      {!open && saveError && <Error text={saveError} />}
      {writeError === "delete" && <Error text={t("Could not delete this memory.")} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {memories.map((m, idx) => (
          <Card key={m.id} verzoegerung={stagger(idx)} className="group">
            <div className="flex items-start justify-between gap-3">
              {/* Let unbroken IDs wrap even on a narrow phone screen. */}
              <div className="min-w-0 flex-1"><p id={`memory-content-${m.id}`} className="text-[15px] leading-relaxed break-words whitespace-pre-wrap">{m.content.length > 400 && !expanded.has(m.id) ? preview(m.content) : m.content}</p>
                {m.content.length > 400 && <button type="button" aria-expanded={expanded.has(m.id)} aria-controls={`memory-content-${m.id}`} className="mt-3 text-xs text-foreground" onClick={() => setExpanded(old => { const next = new Set(old); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; })}>{expanded.has(m.id) ? t("Show less") : t("Read in full")}</button>}
              </div>
              <button
                onClick={() => void handleDelete(m.id)}
                disabled={deleteMemory.isPending}
                aria-label={t("Delete memory")}
                // Touchscreens have no hover state.
                className="mt-0.5 shrink-0 rounded-full p-1.5 text-muted-foreground transition-all hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {m.superseded && <Chip ton="warnung">{t("Superseded version")}</Chip>}
              {space === "all" && <Chip>{labels.get(m.contextSpace ?? "unsorted")}</Chip>}
              {Array.isArray(m.goalRefs) && m.goalRefs.map(id =>
                <button key={id} className="text-xs underline" onClick={() => chooseSpace("all", id)}>{t("Goal #{id}", { id })}</button>)}
              {m.category && <Chip ton={Object.hasOwn(TON, m.category) ? TON[m.category] : "neutral"}>{categoryLabel(m.category)}</Chip>}
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Star className="h-3 w-3" />
                {m.importance}/10
              </span>
              {m.tags.map((tag, index) => (
                <Chip key={index}>#{tag}</Chip>
              ))}
              <span className="ml-auto text-[11px] text-muted-foreground">
                {formatDistanceToNow(new Date(m.createdAt), { addSuffix: true, locale: dateLocale })}
              </span>
            </div>
          </Card>
        ))}
      </div>

      {memories.length === 100 && <Button variant="outline" onClick={() => setCursors(c => [...c, memories[memories.length - 1].id])}>{t("Older entries")}</Button>}
      {!isLoading && !isError && memories.length === 0 && (
        <EmptyState
          icon={Brain}
          titel={search ? t("No matches") : t("No memories yet")}
          hinweis={
            search
              ? t("No results for “{suche}”. Try clearing your filters.", { suche: search })
              : t("This is where Lukas keeps memories from your conversations and notes you add yourself.")
          }
        />
      )}
    </Page>
  );
}
