// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useLanguage, useT } from "@/lib/i18n";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ClipboardCopy, FileUp, Loader2, Sparkles, ArrowLeft, FileJson, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AI_PROVIDER, importPrompt, type AiProvider } from "@/lib/ai-providers";
import { AiLogo } from "@/components/ai-logo";
import { startChat } from "@/lib/chat-bridge";
import { useLocation } from "wouter";
import { api, readFile, type MemoryProposal } from "@/lib/lukas-api";

/*
 * Retrieve reminders from another AI app (or Lukas export) used in the setup wizard and settings.
 * Process: Select providers → Copy promptly → Insert answer → Lukas divides the text into individual
 * memories (with progress; long texts in parts) → Select what is wrong → Take over → "Another AI?".
 * Only what is hooked is stored. Already accepted providers are checked off in the selection and
 * blocked. In the setup assistant, its next button controls the sequence (control + onmode); the
 * component has its own button, e.g. in the settings.
 */
export type ImportState = { aktion: { text: string; aus?: boolean } | null; laedt: boolean; asksForMore?: boolean };
export type ImportControls = { weiter: () => void };

// Cutting long answers (hundreds of memories) into parts: each request remains fast, the output of
// the model is not cut off, and the progress is real instead of being done.
const PART_CHARACTERS = 5000;
const STORAGE_BLOCK = 200;
export function partsText(text: string, max = PART_CHARACTERS): string[] {
  const parts: string[] = [];
  let currentValue = "";
  for (const line of text.split(/\r?\n/)) {
    if (currentValue && currentValue.length + line.length + 1 > max) { parts.push(currentValue); currentValue = ""; }
    currentValue = currentValue ? currentValue + "\n" + line : line;
    while (currentValue.length > max) { parts.push(currentValue.slice(0, max)); currentValue = currentValue.slice(max); }
  }
  if (currentValue.trim()) parts.push(currentValue);
  return parts.filter((t) => t.trim());
}

/** What was pasted instead of memories, and what helps then. */
type OtherKind = "anweisung" | "gespraech" | "code" | "dokument";
const OTHER: Record<OtherKind, string> = {
  anweisung: "These are instructions for an AI, not memories of you. In the chat Lukas can explain them, or work by them from now on.",
  gespraech: "These are whole conversations, not a list of memories. Send the prompt above in the other app and paste its reply here.",
  code: "This is code or data, not memories of you. In the chat Lukas can read it.",
  dokument: "This is a document, not memories of you. In the chat Lukas can read and summarise it.",
};

type Progress = { was: "lesen" | "speichern"; fertig: number; gesamt: number; gefunden: number; seit: number };
type ExportPreview = { daten: unknown; uebersicht: Record<string, number>; erstelltAm: string | null };

const IMPORT_PARTS = [
  { key: "erinnerungen", label: "Erinnerungen", tabelle: "lukas_memories" },
  { key: "ziele", label: "Ziele", tabelle: "lukas_goals" },
  { key: "tagebuch", label: "Tagebuch", tabelle: "lukas_diary" },
  { key: "skills", label: "Skills (als Entwurf)", tabelle: "lukas_skills" },
  { key: "firmenwissen", label: "Firmenwissen", tabelle: "lukas_firmenwissen" },
  { key: "profil", label: "Profil", tabelle: "lukas_profil" },
] as const;

export function MemoryImport({ onFertig: onDone, onAbschluss: onCompletion, onZustand: onState, steuerung: controls }: {
  onFertig?: (count: number) => void;
  /** "No, that's it" after an import (assistant: next step). */
  onAbschluss?: () => void;
  onZustand?: (z: ImportState) => void;
  steuerung?: Ref<ImportControls>;
}) {
  const { t, locale } = useLanguage();
  const [provider, setProvider] = useState<AiProvider | null>(null);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<MemoryProposal[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [other, setOther] = useState<OtherKind | null>(null);
  const [, navigate] = useLocation();
  const [exportPreview, setExportPreview] = useState<ExportPreview | null>(null);
  const [parts, setParts] = useState<Record<string, boolean>>({ erinnerungen: true, ziele: true, tagebuch: true, skills: true, firmenwissen: true, profil: false });
  const [result, setResult] = useState<{ anbieter: AiProvider; text: string } | null>(null);
  const [done, setDone] = useState<Record<string, number>>({});
  const [, setIntervalValue] = useState(0);
  const fileField = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const controlled = Boolean(controls);
  const loading = Boolean(progress) || loadingFile;

  // Seconds display during reading.
  useEffect(() => {
    if (!progress) return;
    const t = setInterval(() => setIntervalValue((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [progress]);

  // When switching to Preview, Progress or Result, show the beginning of the range instead of
  // jumping to the prompt.
  const phase = result ? "fertig" : progress ? "laeuft" : proposals ? "vorschau" : exportPreview ? "export" : provider ? "eingabe" : "auswahl";
  useEffect(() => {
    if (phase === "eingabe" || phase === "auswahl") return;
    top.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [phase]);

  const back = () => {
    setProvider(null); setText(""); setProposals(null); setExportPreview(null); setError(null); setResult(null);
    setSelected(new Set()); setOther(null); setCopied(false);
  };

  const copy = async () => {
    if (!provider) return;
    try { await navigator.clipboard.writeText(importPrompt(provider, t)); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setError(t("Could not copy. Select the text and copy it manually.")); }
  };

  const splitValue = async () => {
    if (!provider || !text.trim() || loading) return;
    const pieces = partsText(text);
    const found: MemoryProposal[] = [];
    const seen = new Set<string>();
    let kind: OtherKind | null = null;
    setError(null); setOther(null);
    setProgress({ was: "lesen", fertig: 0, gesamt: pieces.length, gefunden: 0, seit: Date.now() });
    try {
      for (let i = 0; i < pieces.length; i++) {
        const r = await api<{ vorschlaege: MemoryProposal[]; art?: string }>("/lukas/erinnerungen/vorschau", { body: { text: pieces[i], anbieter: provider.id } });
        if (!r.vorschlaege.length && r.art && r.art in OTHER) kind ??= r.art as OtherKind;
        for (const v of r.vorschlaege) {
          const keyValue = v.inhalt.toLowerCase().replace(/\s+/g, " ").trim();
          if (seen.has(keyValue)) continue;
          seen.add(keyValue); found.push(v);
        }
        setProgress((f) => f && { ...f, fertig: i + 1, gefunden: found.length });
      }
      if (!found.length && kind) { setOther(kind); return; }
      setProposals(found);
      setSelected(new Set(found.map((_, i) => i)));
      if (!found.length) setError(t("I could not find any memories in that text."));
    } catch (e) {
      if (found.length) { setProposals(found); setSelected(new Set(found.map((_, i) => i))); }
      setError((e instanceof Error ? apiMessage(e.message, t) : t("Could not split the text into memories")) + (found.length ? t(" — {v1} memories found so far are listed below.", { v1: found.length }) : ""));
    } finally { setProgress(null); }
  };

  const complete = (a: AiProvider, count: number, notice: string) => {
    setDone((e) => ({ ...e, [a.id]: (e[a.id] ?? 0) + count }));
    setResult({ anbieter: a, text: notice });
    onDone?.(count);
  };

  const takeOver = async () => {
    if (!provider || !proposals || loading) return;
    const entriesValue = proposals.filter((_, i) => selected.has(i));
    if (!entriesValue.length) return;
    setError(null);
    setProgress({ was: "speichern", fertig: 0, gesamt: entriesValue.length, gefunden: 0, seit: Date.now() });
    let saved = 0;
    try {
      for (let i = 0; i < entriesValue.length; i += STORAGE_BLOCK) {
        const r = await api<{ gespeichert: number }>("/lukas/erinnerungen/import", { body: { eintraege: entriesValue.slice(i, i + STORAGE_BLOCK), anbieter: provider.id } });
        saved += r.gespeichert;
        setProgress((f) => f && { ...f, fertig: Math.min(i + STORAGE_BLOCK, entriesValue.length) });
      }
      setProposals(null); setText("");
      complete(provider, saved, t("Imported {v1} memories from {v2}.", { v1: saved, v2: t(provider.name) }));
    } catch (e) {
      if (saved) onDone?.(saved);
      setError((e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")) + (saved ? t(" ({v1} were already saved.)", { v1: saved }) : ""));
    } finally { setProgress(null); }
  };

  const exportChoose = async (file: File | undefined) => {
    if (!file) return;
    setLoadingFile(true); setError(null);
    try {
      const data = JSON.parse(await readFile(file, 30 * 1024 * 1024));
      const r = await api<{ uebersicht: Record<string, number>; erstelltAm: string | null }>("/lukas/sicherung/import/vorschau", { body: { daten: data } });
      setExportPreview({ daten: data, ...r });
    } catch (e) { setError(e instanceof SyntaxError ? t("This file contains invalid JSON.") : e instanceof Error ? apiMessage(e.message, t) : t("Could not read file")); }
    finally { setLoadingFile(false); if (fileField.current) fileField.current.value = ""; }
  };

  const exportRead = async () => {
    if (!exportPreview || !provider || loading) return;
    setLoadingFile(true); setError(null);
    try {
      const r = await api<{ eingelesen: Record<string, number> }>("/lukas/sicherung/import", { body: { daten: exportPreview.daten, auswahl: parts } });
      const sum = Object.values(r.eingelesen).reduce((a, b) => a + b, 0);
      setExportPreview(null);
      complete(provider, sum, t("Imported {v1}.", { v1: Object.entries(r.eingelesen).map(([k, v]) => `${v} ${k}`).join(", ") || "nichts" }));
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Import failed")); }
    finally { setLoadingFile(false); }
  };

  // What the next button of the assistant should do right now.
  const action: ImportState["aktion"] =
    phase === "vorschau" ? { text: t("Import {v1}", { v1: selected.size }), aus: !selected.size }
    : phase === "export" ? { text: t("Import") }
    : phase === "eingabe" && !provider?.datei && text.trim() ? { text: t("Continue") }
    : phase === "laeuft" ? { text: progress?.was === "speichern" ? t("Saving …") : t("Reading …"), aus: true }
    : null;
  const nextRef = useRef<() => void>(() => {});
  nextRef.current = () => {
    if (phase === "vorschau") void takeOver();
    else if (phase === "export") void exportRead();
    else if (phase === "eingabe") void splitValue();
  };
  useImperativeHandle(controls, () => ({ weiter: () => nextRef.current() }), []);
  const actionText = action?.text, actionOff = action?.aus;
  // “Other” can stand for a different AI on every pass through setup.
  const alreadyImported = (a: AiProvider) => a.id in done && !(controlled && a.id === "sonstige");
  const asksForMore = Boolean(result) && AI_PROVIDER.some((a) => !alreadyImported(a));
  useEffect(() => {
    onState?.({ aktion: actionText ? { text: actionText, aus: actionOff } : null, laedt: loading, asksForMore });
  }, [actionText, actionOff, loading, asksForMore, onState]);

  if (result) {
    const question = t("Do you want to bring over memories from another AI?");
    return (
      <motion.div ref={top} className="ki-ablauf" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        {controlled && asksForMore && <h2>{question}</h2>}
        <p role="status" className="ki-ok"><Check size={15} /> {result.text}</p>
        {asksForMore && (
          <div className="ki-nochmal">
            {!controlled && <p className="ki-titel">{question}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={back}><Plus size={16} /> {t("Yes, choose another AI")}</Button>
              {onCompletion && <Button variant="outline" onClick={onCompletion}>{t("No, continue")}</Button>}
            </div>
          </div>
        )}
      </motion.div>
    );
  }

  if (!provider) {
    return (
      <div className="ki-raster" role="group" aria-label={t("Choose an app")}>
        {AI_PROVIDER.map((a, i) => {
          const doneValue = alreadyImported(a);
          return (
            <motion.button
              key={a.id} type="button" className={`ki-karte${doneValue ? " ki-karte--fertig" : ""}`}
              disabled={doneValue} aria-disabled={doneValue}
              aria-label={doneValue ? t("{v1} already imported ({v2})", { v1: t(a.name), v2: done[a.id] }) : t(a.name)}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04, type: "spring", stiffness: 260, damping: 24 }}
              whileHover={doneValue ? undefined : { y: -3 }} whileTap={doneValue ? undefined : { scale: 0.97 }}
              onClick={() => { if (!doneValue) { setProvider(a); setResult(null); } }}
            >
              {doneValue && <span className="ki-karte-haken" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
              <ProviderLogo a={a} />
              <span className="ki-name">{t(a.name)}</span>
            </motion.button>
          );
        })}
      </div>
    );
  }

  return (
    <motion.div ref={top} className="ki-ablauf" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }}>
      <button type="button" className="ki-zurueck" onClick={back} disabled={loading}><ArrowLeft size={15} aria-hidden="true" /> {t("Choose another app")}</button>
      <div className="ki-kopf">
        <ProviderLogo a={provider} />
        <div>
          <p className="ki-titel">{t(provider.name)}</p>
          <p className="ki-hinweis">{t(provider.hinweis)}</p>
        </div>
      </div>

      {progress ? (
        <ProgressDisplay f={progress} />
      ) : provider.datei ? (
        exportPreview ? (
          <div className="ki-auswahl">
            <p className="text-sm text-muted-foreground">Export{exportPreview.erstelltAm ? t(" from {date}", { date: new Date(exportPreview.erstelltAm).toLocaleString(locale) }) : ""}{t(". What do you want to import?")}</p>
            {IMPORT_PARTS.map((part) => (
              <label key={part.key} className="ki-haken">
                <input type="checkbox" checked={parts[part.key]} onChange={(e) => setParts((s) => ({ ...s, [part.key]: e.target.checked }))} />
                <span>{t(part.label)}</span>
                <span className="ki-anzahl">{exportPreview.uebersicht[part.tabelle] ?? 0}</span>
              </label>
            ))}
            {!controlled && <Button onClick={exportRead} disabled={loading}>{loading ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Import")}</Button>}
          </div>
        ) : (
          <>
            <input ref={fileField} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => exportChoose(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => fileField.current?.click()} disabled={loading}>
              {loading ? <Loader2 className="animate-spin" size={16} /> : <FileUp size={16} />} {t("Select export file")}
            </Button>
          </>
        )
      ) : proposals ? (
        <div className="ki-vorschau">
          <p className="ki-hinweis">{t("Lukas split your text into separate memories. Uncheck any that are wrong. Only checked memories will be saved.")}</p>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{selected.size} {t("of")} {proposals.length} {t("selected")}</p>
            <button type="button" className="text-sm underline" onClick={() => setSelected(selected.size === proposals.length ? new Set() : new Set(proposals.map((_, i) => i)))}>
              {selected.size === proposals.length ? t("None") : t("All")}
            </button>
          </div>
          <ul className="ki-liste">
            {proposals.map((v, i) => (
              <li key={i}>
                <label className="ki-haken">
                  <input type="checkbox" checked={selected.has(i)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                  <span>{v.inhalt}</span>
                  <span className="ki-anzahl">{v.kategorie}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setProposals(null)}>{t("Edit text")}</Button>
            {!controlled && <Button onClick={takeOver} disabled={loading || !selected.size}><Check size={16} /> {t("Import {v1}", { v1: selected.size })}</Button>}
          </div>
        </div>
      ) : (
        <>
          <div className="ki-prompt">
            <div className="ki-prompt-kopf">
              <span>{t("1. Send this prompt to {app}", { app: t(provider.name) })}</span>
              <button type="button" onClick={copy}>{copied ? <><Check size={14} /> {t("Copied")}</> : <><ClipboardCopy size={14} /> {t("Copy")}</>}</button>
            </div>
            <pre>{importPrompt(provider, t)}</pre>
          </div>
          <label className="ki-label" htmlFor="ki-antwort">{t("2. Paste the reply here")}</label>
          <Textarea id="ki-antwort" rows={7} value={text} onChange={(e) => { setText(e.target.value); setOther(null); }} placeholder={t("- My name is …\n- I work as …")} />
          <p className="ki-hinweis">3. {controlled ? t("Continue") : t("Split into memories")}{t(". Lukas will split the text into separate memories. You can review the list and decide what to save.")}</p>
          {other && <div role="status" className="ki-nochmal">
            <p className="ki-titel">{t("No memories in it")}</p>
            <p className="ki-hinweis">{t(OTHER[other])}</p>
            {other !== "gespraech" && !controlled && <Button variant="outline" onClick={() => startChat((other === "anweisung"
              ? t("Here are instructions I use for an AI. Tell me briefly what they say, and ask me whether you should work by them.")
              : t("Read this and tell me briefly what is in it.")) + "\n\n" + text, "draft", navigate)}>{t("Give it to Lukas in the chat")}</Button>}
          </div>}
          {!controlled && (
            <Button onClick={splitValue} disabled={loading || !text.trim()}>
              <Sparkles size={16} /> {t("Split into memories")}
            </Button>
          )}
        </>
      )}

      <AnimatePresence>
        {error && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{error}</motion.p>}
      </AnimatePresence>
    </motion.div>
  );
}

function ProgressDisplay({ f }: { f: Progress }) {
  const t = useT();
  const seconds = Math.max(0, Math.round((Date.now() - f.seit) / 1000));
  const read = f.was === "lesen";
  // A part is running straight: Show half step so that the bar is not standing.
  const share = f.gesamt ? Math.min(1, (f.fertig + (f.fertig < f.gesamt ? 0.5 : 0)) / f.gesamt) : 0;
  const title = read
    ? f.gesamt > 1 ? t("Reading part {v1} of {v2} …", { v1: Math.min(f.fertig + 1, f.gesamt), v2: f.gesamt }) : t("Lukas is reading your text …")
    : t("Saving {v1} memories …", { v1: f.gesamt });
  return (
    <div className="ki-fortschritt" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium"><Loader2 size={14} className="mr-1 inline animate-spin" aria-hidden="true" />{title}</span>
        <span className="text-muted-foreground tabular-nums">{seconds} s</span>
      </div>
      <div className="ki-balken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={t("Progress")}>
        <span style={{ width: `${Math.max(6, share * 100)}%` }} />
      </div>
      <p className="ki-hinweis">
        {read
          ? t("Found {v1} memories{v2}. Each item is identified and categorized individually{v3}.", { v1: f.gefunden, v2: f.gesamt > 1 ? t(" · reading long texts in {v1} parts", { v1: f.gesamt }) : "", v3: f.gesamt > 1 ? "" : t(" — this can take up to a minute for many items") })
          : t("Saved {v1} of {v2}.", { v1: f.fertig, v2: f.gesamt })}
      </p>
    </div>
  );
}

function ProviderLogo({ a }: { a: AiProvider }) {
  return (
    <span className="ki-logo" style={{ background: a.farbe }} aria-hidden="true">
      {a.logo ? <AiLogo id={a.logo} groesse={22} />
        : a.datei ? <FileJson size={20} />
        : a.id === "sonstige" ? <MoreHorizontal size={20} />
        : a.kuerzel}
    </span>
  );
}

// Preserve the existing module API for consumers.
export type { ImportState as ImportZustand };
export type { ImportControls as ImportSteuerung };
export { partsText as teileText };
export { MemoryImport as ErinnerungsImport };
