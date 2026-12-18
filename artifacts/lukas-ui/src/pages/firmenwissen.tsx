// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Building2, Eye, EyeOff, MessageSquare, Pencil, Plus, Trash2, Upload, X, Check, Loader2 } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Seite, Karte, Leer, Laedt, Fehler, Chip, staffel } from "@/components/seite";
import { FirmenwissenImport } from "@/components/firmenwissen-import";
import { api, BEREICH_NAMEN, type WissensEintrag } from "@/lib/lukas-api";
import { queueChat } from "@/lib/chat-draft";
import "./einrichtung.css";

/*
 * Firmenwissen: was Lukas ueber dein Geschaeft weiss und in Website-Chat,
 * WhatsApp und Telefon sagen darf.
 *
 * "Oeffentlich" heisst: darf Kunden gegenueber genannt werden. Interne
 * Eintraege kennt nur dein privater Lukas. Telefon-Briefings gehen nur an
 * den Telefonkanal.
 */
type Entwurf = { id?: number; titel: string; inhalt: string; bereich: string; oeffentlich: boolean };
const LEER: Entwurf = { titel: "", inhalt: "", bereich: "angebot", oeffentlich: true };
const BEREICHE = Object.keys(BEREICH_NAMEN);

export default function Firmenwissen() {
  const t = useT();
  const [eintraege, setEintraege] = useState<WissensEintrag[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [entwurf, setEntwurf] = useState<Entwurf | null>(null);
  const [importOffen, setImportOffen] = useState(false);
  const [filter, setFilter] = useState<string>("alle");
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [, navigate] = useLocation();

  const laden = useCallback(() => {
    api<{ eintraege: WissensEintrag[] }>("/lukas/firmenwissen")
      .then((d) => { setEintraege(d.eintraege); setLadeFehler(null); })
      .catch(() => setLadeFehler(t("Das Firmenwissen konnte nicht geladen werden.")));
  }, []);
  useEffect(laden, [laden]);

  const speichern = async () => {
    if (!entwurf) return;
    setSpeichert(true); setFehler(null);
    try {
      const { id, ...body } = entwurf;
      await api(id ? `/lukas/firmenwissen/${id}` : "/lukas/firmenwissen", { method: id ? "PATCH" : "POST", body: { ...body, quelle: id ? undefined : "text" } });
      setEntwurf(null); laden();
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")); }
    finally { setSpeichert(false); }
  };

  const loeschen = async (e: WissensEintrag) => {
    if (!window.confirm(t("„{v1}“ löschen?", { v1: e.titel }))) return;
    await api(`/lukas/firmenwissen/${e.id}`, { method: "DELETE" }).catch(() => {});
    laden();
  };

  const umschalten = async (e: WissensEintrag) => {
    await api(`/lukas/firmenwissen/${e.id}`, { method: "PATCH", body: { oeffentlich: !e.oeffentlich } }).catch(() => {});
    laden();
  };

  const imChat = () => {
    queueChat(t("Ich möchte dir Firmenwissen beibringen. Frag mich Schritt für Schritt nach Leistungen, Preisen, Referenzen und was du am Telefon sagen sollst, und speichere es mit firmenwissen_speichern. Fang an mit: "), "draft");
    navigate("/chat");
  };

  const sichtbar = (eintraege ?? []).filter((e) => filter === "alle" || e.bereich === filter);

  return (
    <Seite
      icon={Building2}
      titel={t("Firmenwissen")}
      unterzeile={t("Was Lukas über dein Geschäft weiß — für Website-Chat, WhatsApp und Telefon. Öffentliche Einträge darf er Kunden nennen.")}
      aktionen={<>
        <Button variant="outline" onClick={imChat}><MessageSquare size={16} /> {t("Im Chat beibringen")}</Button>
        <Button variant="outline" onClick={() => { setImportOffen((o) => !o); setEntwurf(null); }}><Upload size={16} /> {t("Importieren")}</Button>
        <Button onClick={() => { setEntwurf({ ...LEER }); setImportOffen(false); }}><Plus size={16} /> {t("Neuer Eintrag")}</Button>
      </>}
      unterKopf={
        <div className="segmente" role="tablist" aria-label={t("Bereich filtern")}>
          {["alle", ...BEREICHE].map((b) => (
            <button key={b} type="button" role="tab" aria-selected={filter === b} onClick={() => setFilter(b)} style={filter === b ? { background: "var(--hd-lime)" } : undefined}>
              {b === "alle" ? t("Alle") : t(BEREICH_NAMEN[b])}
              <span className="segmente-zahl">{b === "alle" ? eintraege?.length ?? 0 : (eintraege ?? []).filter((e) => e.bereich === b).length}</span>
            </button>
          ))}
        </div>
      }
    >
      <AnimatePresence>
        {importOffen && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mb-5 overflow-hidden">
            <Karte>
              <div className="mb-3 flex items-center justify-between"><p className="font-semibold">{t("Importieren")}</p><button type="button" aria-label={t("Schließen")} onClick={() => setImportOffen(false)}><X size={18} /></button></div>
              <FirmenwissenImport onFertig={() => laden()} />
            </Karte>
          </motion.div>
        )}
        {entwurf && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="mb-5">
            <Karte>
              <div className="flex flex-col gap-3">
                <Input autoFocus placeholder={t("Titel (z. B. Website-Paket Start)")} value={entwurf.titel} onChange={(e) => setEntwurf({ ...entwurf, titel: e.target.value })} maxLength={200} />
                <Textarea rows={8} placeholder={t("Inhalt — so konkret wie möglich: Leistungen, Preise, Dauer, Bedingungen …")} value={entwurf.inhalt} onChange={(e) => setEntwurf({ ...entwurf, inhalt: e.target.value })} />
                <div className="flex flex-wrap items-center gap-3">
                  <select className="h-10 rounded-xl border border-input bg-background px-3 text-sm" value={entwurf.bereich} onChange={(e) => setEntwurf({ ...entwurf, bereich: e.target.value })} aria-label={t("Bereich")}>
                    {BEREICHE.map((b) => <option key={b} value={b}>{t(BEREICH_NAMEN[b])}</option>)}
                  </select>
                  <label className="ki-haken"><input type="checkbox" checked={entwurf.oeffentlich} onChange={(e) => setEntwurf({ ...entwurf, oeffentlich: e.target.checked })} /><span>{t("Öffentlich (Kunden dürfen es erfahren)")}</span></label>
                </div>
                {fehler && <Fehler text={fehler} />}
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setEntwurf(null)}>{t("Abbrechen")}</Button>
                  <Button onClick={speichern} disabled={speichert || !entwurf.titel.trim() || !entwurf.inhalt.trim()}>{speichert ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Speichern")}</Button>
                </div>
              </div>
            </Karte>
          </motion.div>
        )}
      </AnimatePresence>

      {ladeFehler ? <Fehler text={ladeFehler} /> : !eintraege ? <Laedt /> : sichtbar.length === 0 ? (
        <Leer icon={Building2} titel={t("Noch kein Firmenwissen")} hinweis={t("Importiere deine Website, eine Datei oder Text — oder sag Lukas im Chat: „Merk dir fürs Firmenwissen: …“.")} />
      ) : (
        <div className="grid gap-3">
          {sichtbar.map((e, i) => (
            <Karte key={e.id} verzoegerung={staffel(i)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{e.titel}</p>
                    <Chip ton="akzent">{BEREICH_NAMEN[e.bereich] ? t(BEREICH_NAMEN[e.bereich]) : e.bereich}</Chip>
                    <Chip ton={e.oeffentlich ? "gut" : "neutral"}>{e.oeffentlich ? t("öffentlich") : t("intern")}</Chip>
                    {e.quelle !== "text" && <Chip>{e.quelle}</Chip>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground line-clamp-4">{e.inhalt}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="icon" aria-label={e.oeffentlich ? t("Intern machen") : t("Öffentlich machen")} onClick={() => umschalten(e)}>{e.oeffentlich ? <Eye size={16} /> : <EyeOff size={16} />}</Button>
                  <Button variant="ghost" size="icon" aria-label={t("Bearbeiten")} onClick={() => { setEntwurf({ id: e.id, titel: e.titel, inhalt: e.inhalt, bereich: e.bereich, oeffentlich: e.oeffentlich }); setImportOffen(false); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil size={16} /></Button>
                  <Button variant="ghost" size="icon" aria-label={t("Löschen")} onClick={() => loeschen(e)}><Trash2 size={16} /></Button>
                </div>
              </div>
            </Karte>
          ))}
        </div>
      )}
    </Seite>
  );
}
