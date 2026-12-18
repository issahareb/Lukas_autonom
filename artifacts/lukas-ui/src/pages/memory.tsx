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
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";
import { useSprache } from "@/lib/i18n";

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
  const { t, sprache } = useSprache();
  const dateLocale = sprache === "de" ? de : enUS;
  const categoryLabel = (category: string) => {
    switch (category) {
      case "personal": return t("persönlich");
      case "preference": return t("Vorliebe");
      case "goal": return t("Ziel");
      case "project": return t("Projekt");
      case "finance": return t("Finanzen");
      case "gaming": return "Gaming";
      case "health": return t("Gesundheit");
      case "learning": return t("Lernen");
      case "trading": return "Trading";
      case "work": return t("Arbeit");
      case "conversation": return t("Gespräch");
      case "other": return t("Sonstiges");
      default: return category;
    }
  };
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("kuratiert");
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
    ? t("Speichern nicht bestätigt. Dein Entwurf bleibt erhalten. Prüfe vor dem erneuten Speichern die Liste.")
    : writeError === "save" ? t("Die Erinnerung konnte nicht gespeichert werden. Dein Entwurf bleibt erhalten.") : "";

  // Exclude the chat archive by default so the capped list still shows
  // curated facts. This filter never deletes or edits stored conversations.
  const { data: result, isLoading, isError: readError, refetch } = useGetMemories({
    search: search || undefined,
    category: category !== "all" && category !== "kuratiert" ? category : undefined,
    exclude: category === "kuratiert" ? "conversation" : undefined,
    limit: 100,
  });

  const response = result === undefined && (isLoading || readError) ? [] : result;
  const memories = Array.isArray(response) ? response.filter(validMemory) : [];
  const isError = readError || !Array.isArray(response) || response.length !== memories.length;

  // The status count includes stored items beyond the first page.
  const { data: uebersicht } = useGetLukasStatus();
  const gesamt = uebersicht?.memoriesCount;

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
    <Seite
      icon={Brain}
      titel={t("Gedächtnis")}
      breit
      unterzeile={
        gesamt !== undefined && Number.isSafeInteger(gesamt) && gesamt >= memories.length
          ? t("{n} von {gesamt} geladen", { n: memories.length, gesamt })
          : t("{n} geladen", { n: memories.length })
      }
      aktionen={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2 rounded-full">
              <Plus className="h-4 w-4" /> {t("Neue Erinnerung")}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Erinnerung speichern")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Textarea
                aria-label={t("Was soll Lukas wissen?")}
                placeholder={t("Was soll Lukas wissen?")}
                value={newContent}
                onChange={(e) => { revision.current++; setNewContent(e.target.value); }}
                className="min-h-[100px] text-sm"
              />
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Kategorie")}</label>
                  <Select value={newCat} onValueChange={value => { revision.current++; setNewCat(value); }}>
                    <SelectTrigger aria-label={t("Kategorie")}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Wichtigkeit (1–10)")}</label>
                  <Input type="number" min="1" step="1" aria-invalid={!validImportance} aria-label={t("Wichtigkeit (1–10)")} max="10" value={newImportance} onChange={(e) => { revision.current++; setNewImportance(e.target.value); }} />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">{t("Schlagworte (kommagetrennt)")}</label>
                <Input aria-label={t("Schlagworte (kommagetrennt)")} placeholder={t("ki, projekt, wichtig")} value={newTags} onChange={(e) => { revision.current++; setNewTags(e.target.value); }} className="text-sm" />
              </div>
              <Button onClick={handleCreate} className="w-full rounded-full" disabled={!validImportance || !newContent.trim() || createMemory.isPending}>
                {t("Speichern")}
              </Button>
              {!validImportance && <Fehler text={t("Wähle eine ganze Zahl von 1 bis 10.")} />}
              {saveError && <Fehler text={saveError} />}
            </div>
          </DialogContent>
        </Dialog>
      }
      unterKopf={
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Erinnerungen durchsuchen…")}
              aria-label={t("Erinnerungen durchsuchen")}
              className="h-11 w-full rounded-full bg-muted/60 pl-11 pr-4 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
            />
          </div>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label={t("Nach Kategorie filtern")} className="h-11 w-full rounded-full border-0 bg-muted/60 px-5 text-sm sm:w-52">
              <SelectValue placeholder={t("Kategorie")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="kuratiert">{t("Ohne Chatverlauf")}</SelectItem>
              <SelectItem value="all">{t("Alle")}</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
    >
      {isLoading && <Laedt was={t("Erinnerungen werden geladen…")} />}
      {isError && <><Fehler text={t("Die Erinnerungen konnten nicht geladen werden.")} /><Button variant="outline" onClick={() => void refetch()}>{t("Erneut laden")}</Button></>}
      {!open && saveError && <Fehler text={saveError} />}
      {writeError === "delete" && <Fehler text={t("Die Erinnerung konnte nicht gelöscht werden.")} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {memories.map((m, idx) => (
          <Karte key={m.id} verzoegerung={staffel(idx)} className="group">
            <div className="flex items-start justify-between gap-3">
              {/* Let unbroken IDs wrap even on a narrow phone screen. */}
              <div className="min-w-0 flex-1"><p id={`memory-content-${m.id}`} className="text-[15px] leading-relaxed break-words whitespace-pre-wrap">{m.content.length > 400 && !expanded.has(m.id) ? preview(m.content) : m.content}</p>
                {m.content.length > 400 && <button type="button" aria-expanded={expanded.has(m.id)} aria-controls={`memory-content-${m.id}`} className="mt-3 text-xs text-foreground" onClick={() => setExpanded(old => { const next = new Set(old); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; })}>{expanded.has(m.id) ? t("Weniger anzeigen") : t("Vollständig lesen")}</button>}
              </div>
              <button
                onClick={() => void handleDelete(m.id)}
                disabled={deleteMemory.isPending}
                aria-label={t("Erinnerung löschen")}
                // Touchscreens have no hover state.
                className="mt-0.5 shrink-0 rounded-full p-1.5 text-muted-foreground transition-all hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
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
          </Karte>
        ))}
      </div>

      {!isLoading && !isError && memories.length === 0 && (
        <Leer
          icon={Brain}
          titel={search ? t("Nichts gefunden") : t("Noch keine Erinnerungen")}
          hinweis={
            search
              ? t("Zu „{suche}“ liegt nichts vor. Ohne Filter siehst du mehr.", { suche: search })
              : t("Was Lukas über dich weiß, sammelt sich hier — aus euren Gesprächen oder von Hand eingetragen.")
          }
        />
      )}
    </Seite>
  );
}
