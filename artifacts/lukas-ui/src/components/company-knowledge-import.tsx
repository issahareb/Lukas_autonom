// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, FileUp, Globe, Loader2, Sparkles, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, readFile, AREA_NAMES, type KnowledgeProposal } from "@/lib/lukas-api";

/*
 * Reading in company knowledge: website, file or pasted text. Lukas breaks it down into entries, you
 * check the preview and save.
 */
type Art = "url" | "datei" | "text";

export function CompanyKnowledgeImport({ startUrl = "", onFertig: onDone }: { startUrl?: string; onFertig?: (count: number) => void }) {
  const t = useT();
  const [art, setArt] = useState<Art>(startUrl ? "url" : "text");
  const [url, setUrl] = useState(startUrl);
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; inhalt: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<KnowledgeProposal[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<string | null>(null);
  const fileField = useRef<HTMLInputElement>(null);

  const sourceDetail = art === "url" ? url : art === "datei" ? file?.name : undefined;

  const preview = async () => {
    setLoading(true); setError(null); setResult(null);
    try {
      const body = art === "url" ? { art, url } : art === "datei" ? { art, text: file?.inhalt ?? "", dateiname: file?.name } : { art, text };
      const r = await api<{ vorschlaege: KnowledgeProposal[] }>("/lukas/firmenwissen/import/vorschau", { body });
      setProposals(r.vorschlaege);
      setSelected(new Set(r.vorschlaege.map((_, i) => i)));
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Preview failed")); }
    finally { setLoading(false); }
  };

  const save = async () => {
    if (!proposals) return;
    setLoading(true); setError(null);
    try {
      const entries = proposals.filter((_, i) => selected.has(i)).map(({titel: title,inhalt: content,bereich: section})=>({titel: title,inhalt: content,bereich: section}));
      const r = await api<{ gespeichert: number; fehler: string[] }>("/lukas/firmenwissen/import", { body: { eintraege: entries, quelle: art, quelleDetail: sourceDetail } });
      setResult(t("Saved {v1} entries.{v2}", { v1: r.gespeichert, v2: r.fehler.length ? t(" Skipped {v1}", { v1: r.fehler.join("; ") }) : "" }));
      setProposals(null); setText(""); setFile(null);
      onDone?.(r.gespeichert);
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setLoading(false); }
  };

  const ready = art === "url" ? !!url.trim() : art === "datei" ? !!file : !!text.trim();

  return (
    <div className="ki-ablauf">
      {proposals ? (
        <div className="ki-vorschau">
          <p className="text-sm text-muted-foreground">{proposals.length} {t("entries found. Deselect anything to exclude. Imported entries stay internal until you share them under Company knowledge.")}</p>
          <ul className="ki-liste">
            {proposals.map((v, i) => (
              <li key={i}>
                <label className="ki-haken ki-haken--block">
                  <input type="checkbox" checked={selected.has(i)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                  <span>
                    <b>{v.titel}</b> <span className="ki-anzahl">{AREA_NAMES[v.bereich] ?? v.bereich}</span>
                    <span className="ki-auszug">{v.inhalt.slice(0, 220)}{v.inhalt.length > 220 ? " …" : ""}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setProposals(null)}>{t("Back")}</Button>
            <Button onClick={save} disabled={loading || !selected.size}>{loading ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {selected.size} {t("save")}</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="segmente" role="tablist" aria-label={t("Source")}>
            {([["url", Globe, t("Website")], ["datei", FileUp, t("File")], ["text", Type, "Text"]] as const).map(([id, Icon, label]) => (
              <button key={id} type="button" role="tab" aria-selected={art === id} className="segment" data-aktiv={art === id || undefined} onClick={() => setArt(id)}>
                <Icon size={15} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          {art === "url" && <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("https://your-company.example")} inputMode="url" aria-label={t("Website address")} />}
          {art === "datei" && (
            <>
              <input ref={fileField} type="file" accept=".txt,.md,.markdown,.json,.csv,.html,text/*" className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try { setFile({ name: f.name, inhalt: await readFile(f, 5 * 1024 * 1024) }); setError(null); }
                  catch (err) { setError(err instanceof Error ? apiMessage(err.message, t) : t("Could not read file")); }
                }} />
              <Button variant="outline" onClick={() => fileField.current?.click()}><FileUp size={16} /> {file ? file.name : t("Select file (text, Markdown, JSON, CSV)")}</Button>
            </>
          )}
          {art === "text" && <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Services, pricing, references, opening hours, how to address you over the phone …")} aria-label={t("Company knowledge as text")} />}
          <Button onClick={preview} disabled={loading || !ready}>{loading ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />} {t("Read and organize")}</Button>
        </>
      )}
      <AnimatePresence>
        {error && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{error}</motion.p>}
        {result && <motion.p key="e" role="status" className="ki-ok" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}><Check size={15} /> {result}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

// Preserve the existing module API for consumers.
export { CompanyKnowledgeImport as FirmenwissenImport };
