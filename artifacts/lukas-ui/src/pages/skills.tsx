// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useState } from "react";
import {
  useListSkills,
  useSetSkillStatus,
  useImportSkill,
  useLearnSkills,
  getListSkillsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { GraduationCap, Sparkles, Download, AlertTriangle, ChevronDown, FlaskConical, Check, Archive, Undo2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";

type Status = "entwurf" | "probe" | "aktiv" | "archiviert";
type Skill = {
  id: number; name: string; beschreibung: string; anleitung: string; status: Status; version: number; nutzungen: number;
  herkunft?: "manuell" | "destilliert" | "import"; quelle?: Record<string, unknown>; warnungen?: string[]; erfolge?: number; fehlschlaege?: number;
};

const HERKUNFT: Record<string, string> = { destilliert: "aus eigener Arbeit", import: "importiert", manuell: "von Lukas notiert" };
const ABSCHNITTE: { status: Status; titel: string; hinweis: string }[] = [
  { status: "entwurf", titel: "Zu prüfen", hinweis: "Entwürfe sieht Lukas nicht. Erst erproben oder freigeben." },
  { status: "probe", titel: "In Probe", hinweis: "Zwei verschiedene, positiv bewertete Aufgaben können die getestete Version aktivieren. Eigene Lernbeispiele zählen dafür nicht. Zwei negative Bewertungen setzen sie auf Entwurf zurück." },
  { status: "aktiv", titel: "Aktiv", hinweis: "Stehen mit Name und einem Satz in Lukas' Kontext; die Anleitung holt er bei Bedarf." },
  { status: "archiviert", titel: "Archiviert", hinweis: "Ältere Versionen und verworfene Entwürfe." },
];

/*
 * Was Lukas gelernt hat — und was er lernen darf.
 *
 * Neue Skills entstehen von selbst (aus wiederholten erfolgreichen Läufen),
 * per Import einer SKILL.md oder weil Lukas einen Ablauf notiert. Alle landen
 * hier als Entwurf: eine Anleitung, die in jeden Zug wandert, ist zu mächtig,
 * um sie ungesehen zu übernehmen. Warnungen markieren verdächtige Stellen.
 */
export default function Skills() {
  const t = useT();
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useListSkills();
  const setStatus = useSetSkillStatus();
  const importieren = useImportSkill();
  const lernen = useLearnSkills();
  const [quelle, setQuelle] = useState("");
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null);
  const [offen, setOffen] = useState<number | null>(null);
  const [archivSichtbar, setArchivSichtbar] = useState(false);

  const skills = (Array.isArray(data) ? data : []) as Skill[];
  const neu = () => qc.invalidateQueries({ queryKey: getListSkillsQueryKey() });

  const status = async (id: number, s: Status) => {
    try { await setStatus.mutateAsync({ id, data: { status: s } }); await neu(); }
    catch { setMeldung({ ok: false, text: t("Status konnte nicht geändert werden.") }); }
  };

  const importiere = async () => {
    const wert = quelle.trim();
    if (!wert) return;
    const istUrl = /^https:\/\/\S+$/.test(wert);
    setMeldung(null);
    try {
      const r = await importieren.mutateAsync({ data: istUrl ? { url: wert } : { text: wert } });
      setMeldung({ ok: true, text: r.meldung });
      setQuelle("");
      await neu();
    } catch (err) {
      const text = (err as { data?: { error?: string } })?.data?.error;
      setMeldung({ ok: false, text: text ? apiMessage(text, t) : t("Import fehlgeschlagen.") });
    }
  };

  const jetztLernen = async () => {
    setMeldung(null);
    try {
      const r = await lernen.mutateAsync();
      const teile = [
        t("{v1} Läufe angesehen", { v1: r.laeufe }),
        r.neu.length ? t("neu: {v1}", { v1: r.neu.join(", ") }) : t("kein neuer Ablauf mit 3 erfolgreichen Wiederholungen"),
        r.befoerdert.length ? t("freigegeben nach Probe: {v1}", { v1: r.befoerdert.join(", ") }) : "",
        r.zurueck.length ? t("zurück in Entwurf: {v1}", { v1: r.zurueck.join(", ") }) : "",
        r.schwach.length ? t("schwache Quote: {v1}", { v1: r.schwach.join(", ") }) : "",
      ].filter(Boolean);
      setMeldung({ ok: true, text: teile.join(" · ") });
      await neu();
    } catch { setMeldung({ ok: false, text: t("Lernen fehlgeschlagen.") }); }
  };

  return (
    <Seite
      icon={GraduationCap}
      titel="Skills"
      unterzeile={t("Was Lukas gelernt hat. Neues bleibt Entwurf, bis du es erprobst oder freigibst. „Aus Erledigtem lernen“ macht aus Abläufen, die er schon dreimal erfolgreich erledigt hat, einen Skill-Entwurf.")}
      aktionen={
        <button
          type="button"
          onClick={jetztLernen}
          disabled={lernen.isPending}
          title={t("Lukas sieht sich seine Chats der letzten Zeit an. Hat er denselben Ablauf mindestens dreimal erfolgreich erledigt, legt er daraus einen Skill-Entwurf an. Erprobte Skills mit guter Quote werden freigegeben, schwache gehen zurück in den Entwurf.")}
          className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
        >
          <Sparkles className="h-4 w-4" /> {lernen.isPending ? t("Schaut sich die Arbeit an…") : t("Aus Erledigtem lernen")}
        </button>
      }
    >
      <div className="space-y-6">
        <section className="card-soft space-y-3 rounded-3xl p-5">
          <h2 className="font-medium">{t("Skill lernen")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Link zu einer SKILL.md (GitHub-Ordner geht auch) oder den Inhalt einfügen. Format: YAML-Kopf mit")}
            <code className="mx-1 font-mono">name</code>{t("und")}<code className="mx-1 font-mono">description</code>{t(", darunter die Anleitung.")}
          </p>
          {quelle.includes("\n") ? (
            <Textarea aria-label="SKILL.md" value={quelle} onChange={(e) => setQuelle(e.target.value)} rows={8} className="font-mono text-xs" />
          ) : (
            <Input aria-label={t("SKILL.md-Link oder Inhalt")} placeholder="https://github.com/…/SKILL.md" value={quelle} onChange={(e) => setQuelle(e.target.value)}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t.includes("\n")) { e.preventDefault(); setQuelle(t); } }} />
          )}
          <div className="flex items-center justify-between gap-3">
            {meldung ? (
              <p role="status" className={`text-sm ${meldung.ok ? "text-muted-foreground" : "text-destructive"}`}>{meldung.text}</p>
            ) : <span />}
            <button
              type="button"
              onClick={importiere}
              disabled={!quelle.trim() || importieren.isPending}
              className="flex shrink-0 items-center gap-2 rounded-full bg-muted px-4 py-2 text-sm font-medium transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
            >
              <Download className="h-4 w-4" /> {t("Importieren")}
            </button>
          </div>
        </section>

        {isLoading && <Laedt />}
        {isError && (
          <div className="space-y-2">
            <Fehler text={t("Die Skills konnten nicht geladen werden.")} />
            <button type="button" onClick={() => refetch()} className="text-sm text-primary">{t("Erneut laden")}</button>
          </div>
        )}
        {!isLoading && !isError && skills.length === 0 && (
          <Leer icon={GraduationCap} titel={t("Noch keine Skills")}
            hinweis={t("Sobald Lukas einen Ablauf dreimal erfolgreich erledigt hat, schlägt er hier einen Skill vor. Oder importiere eine SKILL.md.")} />
        )}

        {ABSCHNITTE.map(({ status: s, titel, hinweis }) => {
          const liste = skills.filter((k) => k.status === s);
          if (!liste.length) return null;
          const zu = s === "archiviert" && !archivSichtbar;
          return (
            <section key={s} className="space-y-3" aria-label={titel}>
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-medium">{t(titel)} <span className="text-muted-foreground">· {liste.length}</span></h2>
                {s === "archiviert" && (
                  <button type="button" onClick={() => setArchivSichtbar((v) => !v)} className="text-sm text-primary">
                    {zu ? t("Zeigen") : t("Ausblenden")}
                  </button>
                )}
              </div>
              {!zu && <p className="px-1 text-sm text-muted-foreground">{t(hinweis)}</p>}
              {!zu && liste.map((k, i) => (
                <Karte key={k.id} verzoegerung={staffel(i)} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium">{k.name}</span>
                    <Chip>v{k.version}</Chip>
                    {k.herkunft && <Chip ton={k.herkunft === "destilliert" ? "akzent" : k.herkunft === "import" ? "info" : "neutral"}>{t(HERKUNFT[k.herkunft])}</Chip>}
                    {(k.erfolge ?? 0) + (k.fehlschlaege ?? 0) > 0 && (
                      <Chip ton={(k.fehlschlaege ?? 0) > (k.erfolge ?? 0) ? "schlecht" : "gut"}>
                        {k.erfolge} {t("von")} {(k.erfolge ?? 0) + (k.fehlschlaege ?? 0)} {t("gewerteten Läufen positiv")}
                      </Chip>
                    )}
                    {k.nutzungen > 0 && <span className="text-xs text-muted-foreground">{k.nutzungen}{t("× gelesen")}</span>}
                  </div>
                  <p className="text-sm">{k.beschreibung}</p>
                  {(k.warnungen ?? []).length > 0 && (
                    <div className="flex flex-wrap items-center gap-2" aria-label={t("Warnungen")}>
                      <AlertTriangle className="h-4 w-4 text-[color:var(--warn)]" />
                      {(k.warnungen ?? []).map((w) => <Chip key={w} ton="warnung">{w}</Chip>)}
                    </div>
                  )}
                  {typeof k.quelle?.url === "string" && (
                    <p className="truncate text-xs text-muted-foreground">{t("Quelle:")} {k.quelle.url}</p>
                  )}
                  <button type="button" onClick={() => setOffen(offen === k.id ? null : k.id)} aria-expanded={offen === k.id}
                    className="flex items-center gap-1 text-sm text-primary">
                    <ChevronDown className={`h-4 w-4 transition-transform ${offen === k.id ? "rotate-180" : ""}`} /> {t("Anleitung")}
                  </button>
                  {offen === k.id && (
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-2xl bg-muted/60 p-4 text-xs leading-relaxed">{k.anleitung}</pre>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {s === "entwurf" && <>
                      <Aktion onClick={() => status(k.id, "probe")} icon={FlaskConical} haupt>{t("Erproben")}</Aktion>
                      <Aktion onClick={() => status(k.id, "aktiv")} icon={Check}>{t("Direkt freigeben")}</Aktion>
                      <Aktion onClick={() => status(k.id, "archiviert")} icon={Archive}>{t("Verwerfen")}</Aktion>
                    </>}
                    {s === "probe" && <>
                      <Aktion onClick={() => status(k.id, "aktiv")} icon={Check} haupt>{t("Freigeben")}</Aktion>
                      <Aktion onClick={() => status(k.id, "entwurf")} icon={Undo2}>{t("Zurück in Entwurf")}</Aktion>
                    </>}
                    {s === "aktiv" && <Aktion onClick={() => status(k.id, "archiviert")} icon={Archive}>{t("Archivieren")}</Aktion>}
                    {s === "archiviert" && <Aktion onClick={() => status(k.id, "entwurf")} icon={Undo2}>{t("Als Entwurf zurückholen")}</Aktion>}
                  </div>
                </Karte>
              ))}
            </section>
          );
        })}
      </div>
    </Seite>
  );
}

function Aktion({ onClick, icon: Icon, haupt = false, children }: { onClick: () => void; icon: typeof Check; haupt?: boolean; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-transform hover:scale-[1.03] ${haupt ? "bg-primary text-primary-foreground" : "bg-muted"}`}
    >
      <Icon className="h-4 w-4" /> {children}
    </button>
  );
}
