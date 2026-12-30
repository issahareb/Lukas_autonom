// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { CutButton } from "@/components/video-editor";
import { apiMessage } from "@/lib/api-message";
import { useT, useLanguage } from "@/lib/i18n";
import { Suspense, useState, useEffect, useCallback } from "react";
import {
  useGenerateHiggsfieldPrompt,
  useGenerateMedia,
  useGetMediaJobs,
  useGetMediaStatus,
  getGetMediaStatusQueryKey,
  getGetMediaJobsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Film,
  Image,
  Sparkles,
  Send,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Clock,
  ExternalLink,
  ChevronRight,
  Wand2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { PrivateStudio } from "@/components/private-studio";
import { PageHeader } from "@/components/page-header";
import { Error as ErrorValue } from "@/components/page";

type MediaType = "image" | "video";
type Step = "vision" | "prompt" | "generating" | "done";
type CatalogModel = { id: string; name?: string; wofuer: string };

interface GeneratedPromptData {
  prompt: string;
  negativePrompt?: string | null;
  suggestedModel: string;
  aspectRatio?: string | null;
  duration?: number | null;
  reasoning: string;
}

function JobStatusBadge({ status }: { status: string }) {
  const t = useT();
  const configs: Record<string, { color: string; icon: React.ReactNode }> = {
    pending: { color: "bg-[var(--warn-soft)] text-[color:var(--warn)] border-[color:var(--warn-line)]", icon: <Clock className="w-3 h-3" /> },
    processing: { color: "bg-[var(--info-soft)] text-[color:var(--info)] border-[color:var(--info-line)]", icon: <Loader2 className="w-3 h-3 animate-spin" /> },
    completed: { color: "bg-[var(--ok-soft)] text-[color:var(--ok)] border-[color:var(--ok-line)]", icon: <CheckCircle2 className="w-3 h-3" /> },
    failed: { color: "bg-[var(--bad-soft)] text-[color:var(--bad)] border-[color:var(--bad-line)]", icon: <AlertCircle className="w-3 h-3" /> },
  };
  const cfg = configs[status] ?? configs.pending;
  // No quote in capital letters – the state in German is sufficient.
  const text: Record<string, string> = {
    pending: t("pending #2"),
    processing: t("running"),
    completed: t("done"),
    failed: t("failed"),
  };
  return (
    <span className={`text-xs px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 ${cfg.color}`}>
      {cfg.icon} {text[status] ?? status}
    </span>
  );
}

function JobCard({ job }: { job: { id: number; requestId?: string | null; status: string; prompt: string; vision?: string | null; mediaType: string; resultUrl?: string | null; error?: string | null; createdAt: string } }) {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const { data: statusData } = useGetMediaStatus(job.requestId!, {
    query: {
      queryKey: getGetMediaStatusQueryKey(job.requestId!),
      enabled: !!job.requestId && (job.status === "processing" || job.status === "pending"),
      refetchInterval: job.status === "processing" ? 3000 : false,
    },
  });

  useEffect(() => {
    if (statusData?.status === "completed" || statusData?.status === "failed") {
      qc.invalidateQueries({ queryKey: getGetMediaJobsQueryKey() });
    }
  }, [statusData?.status, qc]);

  const displayStatus = statusData?.status ?? job.status;
  const resultUrl = statusData?.resultUrl ?? job.resultUrl;

  return (
    <div className="bg-card card-soft rounded-3xl p-4 hover:border-primary/20 transition-colors">
      {resultUrl && displayStatus === "completed" && (
        <div className="mb-3 rounded-md overflow-hidden bg-black aspect-video relative">
          {job.mediaType === "image" ? (
            <img src={resultUrl} alt={t("Generated image")} className="w-full h-full object-contain" />
          ) : (
            <video src={resultUrl} controls className="w-full h-full" />
          )}
        </div>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium leading-snug line-clamp-2">
            {job.vision ?? job.prompt}
          </div>
          <div className="text-xs text-muted-foreground mt-1 line-clamp-1">{job.prompt}</div>
        </div>
        <JobStatusBadge status={displayStatus} />
      </div>
      {/* Fehlgeschlagene Jobs zeigen jetzt den echten Grund statt nur "FAILED" */}
      {displayStatus === "failed" && job.error && (
        <div className="mt-3 text-xs bg-[var(--bad-soft)] border border-[color:var(--bad-line)] text-[color:var(--bad)] rounded-md px-3 py-2 break-words">
          {apiMessage(job.error, t)}
        </div>
      )}
      <div className="flex items-center gap-3 mt-3 pt-3 border-t border-border/50">
        <span className={`text-xs flex items-center gap-1 ${job.mediaType === "video" ? "text-purple-800" : "text-[color:var(--info)]"}`}>
          {job.mediaType === "video" ? <Film className="w-3 h-3" /> : <Image className="w-3 h-3" />}
          {job.mediaType === "video" ? "Video" : t("Image")}
        </span>
        <span className="text-xs text-muted-foreground ml-auto">
          {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true, locale: locale === "de-DE" ? de : enUS })}
        </span>
        {resultUrl && (
          <a href={resultUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-foreground hover:underline flex items-center gap-1">
            {t("Open")} <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}

export default function Studio() {
  const [direct, setDirect] = useState(false);
  const { sprache } = useLanguage();
  if (!PrivateStudio) return <CloudStudio />;
  return <>
    {direct && <div className="studio-links flex min-w-0 flex-col lg:h-full">
      <PageHeader title="Studio" />
      <ScrollArea className="lg:flex-1">
        <div className="max-w-2xl py-5">
          <Suspense fallback={<Loader2 className="animate-spin" />}>
            <PrivateStudio onCloud={() => setDirect(false)} />
          </Suspense>
        </div>
      </ScrollArea>
    </div>}
    <div style={{ display: direct ? "none" : "contents" }}>
      <CloudStudio openPod={() => setDirect(true)}
        podLabel={sprache === "de" ? "Privates Bildstudio" : "Private image studio"} />
    </div>
  </>;
}

function CloudStudio({ openPod, podLabel }: { openPod?: () => void; podLabel?: string }) {
  const t = useT();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>("vision");
  const [mediaType, setMediaType] = useState<MediaType>("image");
  const [vision, setVision] = useState("");
  const [style, setStyle] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [generatedPrompt, setGeneratedPrompt] = useState<GeneratedPromptData | null>(null);
  const [editedPrompt, setEditedPrompt] = useState("");
  const [actionError, setActionError] = useState("");

  /*
   * Model, format and duration are prefaces of Lukas — and prefaces have to be changed — before
   * that, the three values were naked text: no field, no click, nothing, and in a picture, there was
   * even a duration that does not exist.
   */
  const [chosenModel, setChosenModel] = useState("");
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [durationSec, setDurationSec] = useState(5);

  /*
   * The model catalog comes from the server, and to type it in again would be a second list that
   * would be outdated by the next new model — and that's exactly how the studio has previously been
   * left with three names that are not available in the MCP catalog.
   */
  const [catalog, setCatalog] = useState<Record<MediaType, CatalogModel[]>>({
    image: [],
    video: [],
  });
  const [catalogError, setCatalogError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const token = localStorage.getItem("lukas_token");
    fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/higgsfield/models`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    })
      .then(async r => {
        if (!r.ok) throw Error();
        const data = await r.json();
        for (const type of ["image", "video"]) {
          const list = data?.[type];
          if (!Array.isArray(list) ||
              list.some(m => typeof m?.id !== "string" || !m.id.trim() || typeof m.wofuer !== "string" || (m.name !== undefined && typeof m.name !== "string")) ||
              new Set(list.map(m => m.id)).size !== list.length) throw Error();
        }
        if (!controller.signal.aborted) {
          setCatalog(data);
          setCatalogError(false);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => controller.abort();
  }, [reload]);

  const models = catalog[mediaType];
  const knownModel = models.some(m => m.id === chosenModel);

  const { data: jobs = [], isError: jobsError, isLoading: jobsLoading, refetch: refetchJobs } = useGetMediaJobs();
  const generatePrompt = useGenerateHiggsfieldPrompt();
  const generateMedia = useGenerateMedia();

  const handleGeneratePrompt = async () => {
    if (!vision.trim()) return;
    setActionError("");
    try {
    const result = await generatePrompt.mutateAsync({
      data: {
        vision,
        mediaType,
        style: style || undefined,
        imageUrl: imageUrl || undefined,
      },
    });
    setGeneratedPrompt(result);
    setEditedPrompt(result.prompt);
    setChosenModel(result.suggestedModel);
    setAspectRatio(result.aspectRatio ?? "16:9");
    setDurationSec(result.duration ?? 5);
    setStep("prompt");
    } catch { setActionError(t("Could not create the prompt. Your input is still here.")); }
  };

  const handleGenerate = async () => {
    if (!editedPrompt.trim() || !generatedPrompt || !knownModel) return;
    setStep("generating");
    setActionError("");
    try {
      await generateMedia.mutateAsync({
        data: {
          model: chosenModel,
          prompt: editedPrompt,
          imageUrl: imageUrl || undefined,
          aspectRatio,
          // An image has no duration — the field then remains away.
          duration: mediaType === "video" ? durationSec : undefined,
          vision,
        },
      });
      qc.invalidateQueries({ queryKey: getGetMediaJobsQueryKey() });
      setStep("done");
    } catch {
      setStep("prompt");
      setActionError(t("Generation is unconfirmed. Check the queue before trying again."));
    }
  };

  const handleReset = () => {
    setStep("vision");
    setVision("");
    setStyle("");
    setImageUrl("");
    setGeneratedPrompt(null);
    setEditedPrompt("");
  };

  return (
    // On mobile with each other (the render queue moves under the studio), only from lg next to each
    // other with a fixed height. Before that, the right column was hard w-80 without fallback — on
    // mobile phone width, there was almost nothing left for the left column and the contents moved
    // into each other.
    <div className="flex flex-col lg:flex-row lg:h-full">
      {/* Left: Studio */}
      <div className="studio-links flex min-w-0 flex-1 flex-col">
        <PageHeader
          title="Studio"
          subtitle={t("Describe your idea → AI drafts a prompt → Higgsfield generates your media")}
        >
          {/* Steps indicator */}
          <div className="flex items-center gap-2 flex-wrap">
            {(["vision", "prompt", "generating", "done"] as Step[]).map((s, i) => (
              <div key={s} className="flex items-center gap-2">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
                  step === s ? "bg-primary text-primary-foreground" :
                  ["vision", "prompt", "generating", "done"].indexOf(step) > i ? "bg-primary/30 text-foreground" : "bg-secondary text-muted-foreground"
                }`}>{i + 1}</div>
                <span className="text-xs text-muted-foreground hidden sm:block">
                  {s === "vision" ? "Vision" : s === "prompt" ? "Prompt" : s === "generating" ? t("Render") : t("Done")}
                </span>
                {i < 3 && <ChevronRight className="w-3 h-3 text-muted-foreground" />}
              </div>
            ))}
          </div>
        </PageHeader>

        <ScrollArea className="lg:flex-1">
          <div className="space-y-6 max-w-2xl py-5 sm:py-6">
            <CutButton />
            {openPod && <div><Button type="button" onClick={openPod}><Image className="size-4" />{podLabel}</Button></div>}
            <a className="inline-flex items-center gap-2 text-sm underline" href={import.meta.env.BASE_URL+"plugins?app=higgsfield"}>Higgsfield · {t("Manage connection")} <ExternalLink size={15}/></a>
            {catalogError && <>
              <ErrorValue text={t("Could not load the model catalog. Your draft is still here.")} />
              <Button variant="outline" onClick={() => setReload(n => n + 1)}>{t("Reload model catalog")}</Button>
            </>}
            {actionError && <ErrorValue text={actionError} />}
            {/* Step 1: Vision */}
            {step === "vision" && (
              <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-300">
                <div className="segmente studio-medium">
                  <button
                    type="button"
                    aria-pressed={mediaType === "image"}
                    onClick={() => setMediaType("image")}
                  >
                    <Image className="w-4 h-4" /> {t("Image")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={mediaType === "video"}
                    onClick={() => setMediaType("video")}
                  >
                    <Film className="w-4 h-4" /> Video
                  </button>
                </div>

                {models.length > 0 && (
                  <p className="text-sm text-muted-foreground break-words">
                    {models.map(m => m.name || m.id).join(" · ")}
                  </p>
                )}

                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Your idea")}</label>
                  <Textarea
                    placeholder={mediaType === "image"
                      ? t("For example, a cinematic shot of a woman in a misty Japanese forest at sunrise…")
                      : t("For example, a sports car speeding through a neon-lit city, camera following from behind…")
                    }
                    value={vision}
                    onChange={(e) => setVision(e.target.value)}
                    className="min-h-[120px] text-sm resize-none"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">{t("Style (optional)")}</label>
                  <Input
                    placeholder={t("Cinematic, anime, watercolor, hyperrealistic, dark…")}
                    value={style}
                    onChange={(e) => setStyle(e.target.value)}
                    className="text-sm"
                  />
                </div>

                {mediaType === "video" && (
                  <div className="space-y-2">
                    <label className="text-xs text-muted-foreground">{t("Reference image URL (optional starting image)")}</label>
                    <Input
                      placeholder={t("https://example.com/image.jpg")}
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      className="text-sm"
                    />
                  </div>
                )}

                <Button
                  onClick={handleGeneratePrompt}
                  disabled={!vision.trim() || generatePrompt.isPending}
                  className="w-full gap-2 h-12"
                >
                  {generatePrompt.isPending ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> {t("Lukas is thinking…")}</>
                  ) : (
                    <><Sparkles className="w-4 h-4" /> {t("Create prompt")}</>
                  )}
                </Button>
              </div>
            )}

            {/* Step 2: Prompt review */}
            {step === "prompt" && generatedPrompt && (
              <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-300">
                <div className="bg-primary/5 border border-primary/20 rounded-lg p-4">
                  <div className="text-xs text-foreground mb-2">{t("WHY LUKAS CHOSE THIS")}</div>
                  <p className="text-sm text-muted-foreground leading-relaxed">{generatedPrompt.reasoning}</p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-muted-foreground">{t("Prompt (editable)")}</label>
                    {chosenModel !== generatedPrompt.suggestedModel && (
                      <Badge variant="outline" className="text-xs">
                        {t("Lukas suggested")} {models.find(m => m.id === generatedPrompt.suggestedModel)?.name || generatedPrompt.suggestedModel}
                      </Badge>
                    )}
                  </div>
                  <Textarea
                    value={editedPrompt}
                    onChange={(e) => setEditedPrompt(e.target.value)}
                    className="min-h-[150px] text-sm resize-none"
                  />
                </div>

                {generatedPrompt.negativePrompt && (
                  <div className="space-y-2">
                    <label className="text-xs text-muted-foreground">{t("What to avoid")}</label>
                    <div className="bg-secondary/50 rounded p-3 text-xs text-muted-foreground">
                      {generatedPrompt.negativePrompt}
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="studio-model" className="text-xs text-muted-foreground">{t("Model")}</label>
                    <select
                      id="studio-model"
                      value={knownModel ? chosenModel : ""}
                      onChange={(e) => setChosenModel(e.target.value)}
                      className="w-full bg-secondary/50 rounded-full bg-muted/60 px-4 py-2.5 text-sm outline-none transition-colors focus:bg-muted/60"
                    >
                      {!knownModel && <option value="" disabled>{t("Choose an available model")}</option>}
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.id} — {m.wofuer}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">Format</label>
                    <select
                      value={aspectRatio}
                      onChange={(e) => setAspectRatio(e.target.value)}
                      className="w-full bg-secondary/50 rounded-full bg-muted/60 px-4 py-2.5 text-sm outline-none transition-colors focus:bg-muted/60"
                    >
                      {["16:9", "9:16", "1:1", "4:3", "3:4"].map((r) => (
                        <option key={r} value={r}>
                          {r}
                          {r === "9:16" ? t(" (portrait, TikTok/Reels)") : r === "16:9" ? t(" (landscape)") : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Dauer gibt es nur beim Video. Bei einem Bild ergibt sie keinen Sinn. */}
                  {mediaType === "video" && (
                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">{t("Duration in seconds")}</label>
                      <Input
                        type="number"
                        min={1}
                        max={60}
                        value={durationSec}
                        onChange={(e) => setDurationSec(Math.max(1, Number(e.target.value) || 1))}
                        className="text-sm"
                      />
                    </div>
                  )}
                </div>

                <div className="flex gap-3">
                  <Button variant="outline" onClick={handleReset} className="flex-1">
                    {t("Back")}
                  </Button>
                  <Button onClick={handleGenerate} disabled={!editedPrompt.trim() || !knownModel} className="flex-1 gap-2">
                    <Send className="w-4 h-4" /> {t("Send to Higgsfield")}
                  </Button>
                </div>
              </div>
            )}

            {/* Step 3: Generating */}
            {step === "generating" && (
              <div className="flex flex-col items-center justify-center py-16 space-y-6 animate-in fade-in duration-300">
                <div className="relative">
                  <div className="w-20 h-20 rounded-full border-2 border-primary/20 animate-pulse" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Loader2 className="w-8 h-8 text-foreground animate-spin" />
                  </div>
                </div>
                <div className="text-center space-y-2">
                  <div className="font-bold text-lg">{t("HIGGSFIELD IS RENDERING…")}</div>
                  <div className="text-sm text-muted-foreground">{t("Your idea is taking shape")}</div>
                </div>
              </div>
            )}

            {/* Step 4: Done */}
            {step === "done" && (
              <div className="flex flex-col items-center justify-center py-12 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                <CheckCircle2 className="w-16 h-16 text-[color:var(--ok)]" />
                <div className="text-center space-y-2">
                  <div className="font-bold text-lg">{t("Job in progress")}</div>
                  <div className="text-sm text-muted-foreground">{t("Track progress in the queue")}</div>
                </div>
                <Button onClick={handleReset} className="gap-2">
                  <Wand2 className="w-4 h-4" /> {t("NEW IDEA")}
                </Button>
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      {/* Right: Job list */}
      <div className="studio-queue w-full lg:w-80 shrink-0 flex flex-col">
        <div className="border-b border-border p-4">
          <h2 className="text-sm font-medium">{t("Queue")}</h2>
          <p className="text-xs text-muted-foreground mt-1">{jobs.length} {t("Total jobs")}</p>
        </div>
        <ScrollArea className="lg:flex-1 p-4">
          <div className="space-y-3">
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} />
            ))}
            {jobsError && <><ErrorValue text={t("Could not load media jobs.")} /><Button variant="outline" onClick={() => void refetchJobs()}>{t("Reload")}</Button></>}
            {!jobsLoading && !jobsError && jobs.length === 0 && (
              <div className="text-center py-12">
                <Film className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-xs text-muted-foreground">{t("No jobs yet")}</p>
              </div>
            )}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
