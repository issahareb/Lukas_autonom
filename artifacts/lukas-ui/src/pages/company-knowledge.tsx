// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Building2, Eye, EyeOff, ListFilter, MessageSquare, Pencil, Plus, Trash2, Upload, X, Check, Loader2 } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Page, Card, EmptyState, Loading, Error as ErrorValue, Chip, stagger } from "@/components/page";
import { LiveKnowledge } from "@/components/live-knowledge";
import { CompanyKnowledgeImport } from "@/components/company-knowledge-import";
import { api, AREA_NAMES, type KnowledgeEntry } from "@/lib/lukas-api";
import { queueChat } from "@/lib/chat-draft";
import "./setup-wizard.css";
import "./company-knowledge.css";

/*
 * Company knowledge: what Lukas knows about your business and can say in website chat, WhatsApp and
 * phone. "Public" means: can be named to customers. Internal submissions only know your private
 * Lukas. Phone briefings only go to the phone channel.
 */
type Draft = { id?: number; titel: string; inhalt: string; bereich: string; oeffentlich: boolean };
const emptyDraft: Draft = { titel: "", inhalt: "", bereich: "angebot", oeffentlich: false };
const AREAS = Object.keys(AREA_NAMES);

export default function CompanyKnowledge() {
  const t = useT();
  const [entries, setEntries] = useState<KnowledgeEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const [importPending, setImportPending] = useState(false);
  const [filter, setFilter] = useState<string>("alle");
  const [pending,setPending]=useState<number|null>(null);
  const [changeError,setChangeError]=useState<string|null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, navigate] = useLocation();

  const load = useCallback(() => {
    api<{ eintraege: KnowledgeEntry[] }>("/lukas/firmenwissen")
      .then((d) => { setEntries(d.eintraege); setLoadError(null); })
      .catch(() => setLoadError(t("Could not load company knowledge.")));
  }, []);
  useEffect(load, [load]);

  const edit = ({ id, titel: title, inhalt: content, bereich: section, oeffentlich: isPublic }: KnowledgeEntry) => {
    setImportPending(false);
    setError(null);
    setDraft({ id, titel: title, inhalt: content, bereich: section, oeffentlich: isPublic });
    // The app shell scrolls independently of the window, including on iOS.
    requestAnimationFrame(() => {
      const field = titleField.current;
      if (!field) return;
      field.focus({ preventScroll: true });
      // On desktop the sticky header would cover a top-aligned input.
      const target = window.matchMedia("(min-width: 768px)").matches
        ? field.closest(".workspace-page") ?? field
        : field;
      target.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    });
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(null);
    try {
      const { id, ...body } = draft;
      await api(id ? `/lukas/firmenwissen/${id}` : "/lukas/firmenwissen", { method: id ? "PATCH" : "POST", body: { ...body, quelle: id ? undefined : "text" } });
      setDraft(null); load();
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setSaving(false); }
  };

  const changeEntry = async (e: KnowledgeEntry, remove: boolean) => {
    if (pending !== null || saving) return;
    if (remove && !window.confirm(t("Delete “{v1}”?", { v1: e.titel }))) return;
    setChangeError(null);
    setPending(e.id);
    try {
      await api(`/lukas/firmenwissen/${e.id}`, remove
        ? { method: "DELETE" }
        : { method: "PATCH", body: { oeffentlich: !e.oeffentlich } });
      setDraft(old => old?.id === e.id ? remove ? null : { ...old, oeffentlich: !e.oeffentlich } : old);
      setEntries(old => old && (remove ? old.filter(entry=>entry.id!==e.id) :
        old.map(entry=>entry.id===e.id ? { ...entry, oeffentlich: !e.oeffentlich } : entry)));
      load();
    } catch (reason) {
      setChangeError(reason instanceof Error ? apiMessage(reason.message, t) : t("Saving failed"));
    } finally { setPending(null); }
  };

  const imChat = () => {
    queueChat(t("I want to teach you about my company. Ask me one question at a time about services, prices, references and what to say over the phone. Save the answers with firmenwissen_speichern. Start by asking about "), "draft");
    navigate("/chat");
  };

  const visible = (entries ?? []).filter((e) => filter === "alle" || e.bereich === filter);
  const sections = ["alle", ...AREAS].map((id) => ({
    id,
    name: id === "alle" ? t("All") : t(AREA_NAMES[id]),
    count: id === "alle" ? entries?.length ?? 0 : (entries ?? []).filter((e) => e.bereich === id).length,
  }));

  return (
    <Page
      titel={t("Company knowledge")}
      unterzeile={t("What Lukas knows about your business for website chat, WhatsApp and phone calls. Lukas may share public entries with customers.")}
      aktionen={<>
        <Button variant="outline" onClick={imChat} aria-label={t("Teach in chat")}>
          <MessageSquare size={16} />
          <span className="knowledge-chat-label">{t("Teach in chat")}</span>
          <span className="knowledge-chat-short" aria-hidden="true">Chat</span>
        </Button>
        <Button variant="outline" onClick={() => { setImportPending((o) => !o); setDraft(null); }}><Upload size={16} /> {t("Import #2")}</Button>
        <Button onClick={() => { setDraft({ ...emptyDraft }); setImportPending(false); }}><Plus size={16} /> {t("New entry")}</Button>
      </>}
      unterKopf={
        <>
          <div className="segmente knowledge-tabs" role="tablist" aria-label={t("Filter by section")}>
            {sections.map(({ id, name, count }) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}>
                {name}
                <span className="segmente-zahl">{count}</span>
              </button>
            ))}
          </div>
          <label className="knowledge-filter">
            <ListFilter size={18} aria-hidden="true" />
            <select aria-label={t("Filter by section")} value={filter} onChange={(e) => setFilter(e.target.value)}>
              {sections.map(({ id, name, count }) => <option key={id} value={id}>{name} ({count})</option>)}
            </select>
          </label>
        </>
      }
    >
      {changeError && <p role="alert" className="mb-3 text-destructive">{changeError}</p>}
      <LiveKnowledge />
      <AnimatePresence>
        {importPending && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mb-5 overflow-hidden">
            <Card>
              <div className="mb-3 flex items-center justify-between"><p className="font-semibold">{t("Import #2")}</p><button type="button" aria-label={t("Close")} onClick={() => setImportPending(false)}><X size={18} /></button></div>
              <CompanyKnowledgeImport onFertig={() => load()} />
            </Card>
          </motion.div>
        )}
        {draft && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="mb-5">
            <Card>
              <div className="flex flex-col gap-3">
                <Input ref={titleField} autoFocus={draft.id == null} className="scroll-mt-10" placeholder={t("Title (e.g. Website starter package)")} value={draft.titel} onChange={(e) => setDraft({ ...draft, titel: e.target.value })} maxLength={200} />
                <Textarea rows={8} placeholder={t("Describe services, prices, duration and terms as precisely as possible …")} value={draft.inhalt} onChange={(e) => setDraft({ ...draft, inhalt: e.target.value })} />
                <div className="flex flex-wrap items-center gap-3">
                  <select className="h-10 rounded-xl border border-input bg-background px-3 text-sm" value={draft.bereich} onChange={(e) => setDraft({ ...draft, bereich: e.target.value })} aria-label={t("Section")}>
                    {AREAS.map((b) => <option key={b} value={b}>{t(AREA_NAMES[b])}</option>)}
                  </select>
                  <label className="ki-haken"><input type="checkbox" checked={draft.oeffentlich} onChange={(e) => setDraft({ ...draft, oeffentlich: e.target.checked })} /><span>{t("Public (can be shared with customers)")}</span></label>
                </div>
                {error && <ErrorValue text={error} />}
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setDraft(null)}>{t("Cancel")}</Button>
                  <Button onClick={save} disabled={saving || pending!==null || !draft.titel.trim() || !draft.inhalt.trim()}>{saving ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Save")}</Button>
                </div>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {loadError ? <ErrorValue text={loadError} /> : !entries ? <Loading /> : visible.length === 0 ? (
        <EmptyState icon={Building2} titel={t("No company knowledge yet")} hinweis={t("Import your website, a file or text, or tell Lukas in chat “Remember this about my company …”.")} />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {visible.map((e, i) => (
            <Card key={e.id} verzoegerung={stagger(i)}>
              <div className="knowledge-entry">
                <div className="min-w-0">
                  <p className="font-semibold">{e.titel}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Chip ton="akzent">{AREA_NAMES[e.bereich] ? t(AREA_NAMES[e.bereich]) : e.bereich}</Chip>
                    <Chip ton={e.oeffentlich ? "gut" : "neutral"}>{e.oeffentlich ? t("public") : t("internal")}</Chip>
                    {e.quelle !== "text" && <Chip>{e.quelle}</Chip>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground line-clamp-4">{e.inhalt}</p>
                </div>
                <div className="knowledge-actions">
                  <Button variant="ghost" size="icon" aria-label={e.oeffentlich ? t("Make internal") : t("Make public")} disabled={pending!==null || saving} onClick={() => changeEntry(e,false)}>{e.oeffentlich ? <Eye size={16} /> : <EyeOff size={16} />}</Button>
                  <Button variant="ghost" size="icon" aria-label={t("Edit")} onClick={() => edit(e)}><Pencil size={16} /></Button>
                  <Button variant="ghost" size="icon" aria-label={t("Delete")} disabled={pending!==null || saving} onClick={() => changeEntry(e,true)}><Trash2 size={16} /></Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}
