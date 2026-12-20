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
import { Seite as Page, Karte as Card, Chip, Leer, Laedt as Loading, Fehler as Error, staffel as stagger } from "@/components/page";

type Status = "entwurf" | "probe" | "aktiv" | "archiviert";
type Skill = {
  id: number; name: string; beschreibung: string; anleitung: string; status: Status; version: number; nutzungen: number;
  herkunft?: "manuell" | "destilliert" | "import"; quelle?: Record<string, unknown>; warnungen?: string[]; erfolge?: number; fehlschlaege?: number;
};

const ORIGIN: Record<string, string> = { destilliert: "aus eigener Arbeit", import: "importiert", manuell: "von Lukas notiert" };
const SECTIONS: { status: Status; titel: string; hinweis: string }[] = [
  { status: "entwurf", titel: "Zu prüfen", hinweis: "Entwürfe sieht Lukas nicht. Erst erproben oder freigeben." },
  { status: "probe", titel: "In Probe", hinweis: "Zwei verschiedene, positiv bewertete Aufgaben können die getestete Version aktivieren. Eigene Lernbeispiele zählen dafür nicht. Zwei negative Bewertungen setzen sie auf Entwurf zurück." },
  { status: "aktiv", titel: "Aktiv", hinweis: "Stehen mit Name und einem Satz in Lukas' Kontext; die Anleitung holt er bei Bedarf." },
  { status: "archiviert", titel: "Archiviert", hinweis: "Ältere Versionen und verworfene Entwürfe." },
];

/*
 * What Lukas has learned — and what he is allowed to learn. New skills arise by themselves (from
 * repeated successful runs), by importing a SKILL.md or because Lukas notes a sequence. Everyone
 * ends up here as a draft: a manual that goes on every train is too powerful to take it unseen.
 */
export default function Skills() {
  const t = useT();
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useListSkills();
  const setStatus = useSetSkillStatus();
  const importData = useImportSkill();
  const learning = useLearnSkills();
  const [source, setSource] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [archiveVisible, setArchiveVisible] = useState(false);

  const skills = (Array.isArray(data) ? data : []) as Skill[];
  const newValue = () => qc.invalidateQueries({ queryKey: getListSkillsQueryKey() });

  const status = async (id: number, s: Status, restorePrevious = false) => {
    setNotice(null);
    try {
      await setStatus.mutateAsync({ id, data: { status: s, ...(restorePrevious ? { restorePrevious } : {}) } });
      await newValue();
    } catch (error) {
      const conflict = (error as { status?: number })?.status === 409;
      setNotice({ ok: false, text: conflict ? t("The version changed or the trial is incomplete. Reload the list and review the instructions.") : t("Could not change status.") });
      if (conflict) await newValue();
    }
  };

  const importDataValue = async () => {
    const fieldValue = source.trim();
    if (!fieldValue) return;
    const isUrl = /^https:\/\/\S+$/.test(fieldValue);
    setNotice(null);
    try {
      const r = await importData.mutateAsync({ data: isUrl ? { url: fieldValue } : { text: fieldValue } });
      setNotice({ ok: true, text: r.meldung });
      setSource("");
      await newValue();
    } catch (err) {
      const text = (err as { data?: { error?: string } })?.data?.error;
      setNotice({ ok: false, text: text ? apiMessage(text, t) : t("Import failed.") });
    }
  };

  const nowLearning = async () => {
    setNotice(null);
    try {
      const r = await learning.mutateAsync();
      const parts = [
        t("Reviewed {v1} runs", { v1: r.laeufe }),
        r.neu.length ? t("new drafts ({v1})", { v1: r.neu.join(", ") }) : t("no new workflow with three successful repetitions"),
        r.befoerdert.length ? t("approved after trial ({v1})", { v1: r.befoerdert.join(", ") }) : "",
        r.zurueck.length ? t("returned to draft ({v1})", { v1: r.zurueck.join(", ") }) : "",
        r.schwach.length ? t("low success rate ({v1})", { v1: r.schwach.join(", ") }) : "",
      ].filter(Boolean);
      setNotice({ ok: true, text: parts.join(" · ") });
      await newValue();
    } catch { setNotice({ ok: false, text: t("Learning failed.") }); }
  };

  return (
    <Page
      icon={GraduationCap}
      titel="Skills"
      unterzeile={t("Review what Lukas has learned. New skills stay in draft until you start a trial or approve them. “Learn from past work” drafts skills from workflows completed successfully at least three times.")}
      aktionen={
        <button
          type="button"
          onClick={nowLearning}
          disabled={learning.isPending}
          title={t("Lukas reviews recent chats and drafts a skill for each workflow completed successfully at least three times. Skills that perform well in trials are approved. Others return to draft.")}
          className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
        >
          <Sparkles className="h-4 w-4" /> {learning.isPending ? t("Reviewing past work…") : t("Learn from past work")}
        </button>
      }
    >
      <div className="space-y-6">
        <section className="card-soft space-y-3 rounded-3xl p-5">
          <h2 className="font-medium">{t("Learn a skill")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Paste a SKILL.md link, a GitHub folder URL or the file contents. Use a YAML header with")}
            <code className="mx-1 font-mono">name</code>{t("and")}<code className="mx-1 font-mono">description</code>{t(", followed by the instructions.")}
          </p>
          {source.includes("\n") ? (
            <Textarea aria-label="SKILL.md" value={source} onChange={(e) => setSource(e.target.value)} rows={8} className="font-mono text-xs" />
          ) : (
            <Input aria-label={t("SKILL.md URL or contents")} placeholder="https://github.com/…/SKILL.md" value={source} onChange={(e) => setSource(e.target.value)}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t.includes("\n")) { e.preventDefault(); setSource(t); } }} />
          )}
          <div className="flex items-center justify-between gap-3">
            {notice ? (
              <p role="status" className={`text-sm ${notice.ok ? "text-muted-foreground" : "text-destructive"}`}>{notice.text}</p>
            ) : <span />}
            <button
              type="button"
              onClick={importDataValue}
              disabled={!source.trim() || importData.isPending}
              className="flex shrink-0 items-center gap-2 rounded-full bg-muted px-4 py-2 text-sm font-medium transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
            >
              <Download className="h-4 w-4" /> {t("Import #2")}
            </button>
          </div>
        </section>

        {isLoading && <Loading />}
        {isError && (
          <div className="space-y-2">
            <Error text={t("Could not load skills.")} />
            <button type="button" onClick={() => refetch()} className="text-sm text-primary">{t("Reload")}</button>
          </div>
        )}
        {!isLoading && !isError && skills.length === 0 && (
          <Leer icon={GraduationCap} titel={t("No skills yet")}
            hinweis={t("After completing a workflow successfully three times, Lukas suggests a skill here. You can also import a SKILL.md.")} />
        )}

        {SECTIONS.map(({ status: s, titel: titleValue, hinweis: hint }) => {
          const list = skills.filter((k) => k.status === s);
          if (!list.length) return null;
          const to = s === "archiviert" && !archiveVisible;
          return (
            <section key={s} className="space-y-3" aria-label={titleValue}>
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-medium">{t(titleValue)} <span className="text-muted-foreground">· {list.length}</span></h2>
                {s === "archiviert" && (
                  <button type="button" onClick={() => setArchiveVisible((v) => !v)} className="text-sm text-primary">
                    {to ? t("Show") : t("Hide")}
                  </button>
                )}
              </div>
              {!to && <p className="px-1 text-sm text-muted-foreground">{t(hint)}</p>}
              {!to && list.map((k, i) => (
                <Card key={k.id} verzoegerung={stagger(i)} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium">{k.name}</span>
                    <Chip>v{k.version}</Chip>
                    {k.herkunft && <Chip ton={k.herkunft === "destilliert" ? "akzent" : k.herkunft === "import" ? "info" : "neutral"}>{t(ORIGIN[k.herkunft])}</Chip>}
                    {(k.erfolge ?? 0) + (k.fehlschlaege ?? 0) > 0 && (
                      <Chip ton={(k.fehlschlaege ?? 0) > (k.erfolge ?? 0) ? "schlecht" : "gut"}>
                        {k.erfolge} {t("of")} {(k.erfolge ?? 0) + (k.fehlschlaege ?? 0)} {t("rated runs were positive")}
                      </Chip>
                    )}
                    {k.nutzungen > 0 && <span className="text-xs text-muted-foreground">{k.nutzungen}{t("× read")}</span>}
                  </div>
                  <p className="text-sm">{k.beschreibung}</p>
                  {k.herkunft === "destilliert" && (s === "entwurf" || s === "probe") && (
                    <p className="text-sm text-muted-foreground">{t("Lukas checks this procedure in isolation against new, separately rated tasks. The current version stays available until the trial passes.")}</p>
                  )}
                  {(k.warnungen ?? []).length > 0 && (
                    <div className="flex flex-wrap items-center gap-2" aria-label={t("Warnings")}>
                      <AlertTriangle className="h-4 w-4 text-[color:var(--warn)]" />
                      {(k.warnungen ?? []).map((w) => <Chip key={w} ton="warnung">{w}</Chip>)}
                    </div>
                  )}
                  {typeof k.quelle?.url === "string" && (
                    <p className="truncate text-xs text-muted-foreground">{t("Source #3")} {k.quelle.url}</p>
                  )}
                  <button type="button" onClick={() => setPending(pending === k.id ? null : k.id)} aria-expanded={pending === k.id}
                    className="flex items-center gap-1 text-sm text-primary">
                    <ChevronDown className={`h-4 w-4 transition-transform ${pending === k.id ? "rotate-180" : ""}`} /> {t("Instructions")}
                  </button>
                  {pending === k.id && (
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-2xl bg-muted/60 p-4 text-xs leading-relaxed">{k.anleitung}</pre>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {s === "entwurf" && <>
                      <Action onClick={() => status(k.id, "probe")} icon={FlaskConical} haupt>{t("Start trial")}</Action>
                      {k.herkunft !== "destilliert" && <Action onClick={() => status(k.id, "aktiv")} icon={Check}>{t("Approve directly")}</Action>}
                      <Action onClick={() => status(k.id, "archiviert")} icon={Archive}>{t("Discard")}</Action>
                    </>}
                    {s === "probe" && <>
                      {k.herkunft !== "destilliert" && <Action onClick={() => status(k.id, "aktiv")} icon={Check} haupt>{t("Approve")}</Action>}
                      <Action onClick={() => status(k.id, "entwurf")} icon={Undo2}>{t("Return to draft")}</Action>
                    </>}
                    {s === "aktiv" && typeof (k.quelle?.release as { previousId?: unknown } | undefined)?.previousId === "number" && (
                      <Action onClick={() => status(k.id, "archiviert", true)} icon={Undo2}>{t("Restore previous version")}</Action>
                    )}
                    {s === "aktiv" && <Action onClick={() => status(k.id, "archiviert")} icon={Archive}>{t("Archive")}</Action>}
                    {s === "archiviert" && <Action onClick={() => status(k.id, "entwurf")} icon={Undo2}>{t("Restore as draft")}</Action>}
                  </div>
                </Card>
              ))}
            </section>
          );
        })}
      </div>
    </Page>
  );
}

function Action({ onClick, icon: Icon, haupt: main = false, children }: { onClick: () => void; icon: typeof Check; haupt?: boolean; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-transform hover:scale-[1.03] ${main ? "bg-primary text-primary-foreground" : "bg-muted"}`}
    >
      <Icon className="h-4 w-4" /> {children}
    </button>
  );
}
