// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowRight, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";

function validLink(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 600 &&
    /^https:\/\/(?:huggingface\.co\/[\w.-]+\/[\w.-]+(?:\/(?:blob|resolve)\/[\w.-]+\/[\w.\/-]+\.safetensors(?:\?download=true)?)?|civitai\.com\/(?:models\/\d+(?:\/[\w-]+)?(?:\?modelVersionId=\d+)?|api\/download\/models\/\d+))\/?$/.test(
      value,
    ) &&
    !value.includes("..") &&
    !value.includes("/./")
  );
}

export function podCommand(host: string) {
  if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return "";
  return (
    'f=$(mktemp) && curl -fsSLo "$f" https://raw.githubusercontent.com/issahareb/Lukas_autonom/9507cfce875f2cd1b044d0be3c15a72cde825df1/scripts/comfy-import/worker.py && echo "936325596f30c3fc9a7cede19277a7ec94c952d0ebffa8af3e7be8f86daee76a  $f" | sha256sum -c - && python3 -ISB "$f" --pair ' +
    host
  );
}
type FileOption = {
  name: string;
  folder: string;
  sha256: string;
  revision: string;
  bytes: number;
};
const profileNames: Record<string, string> = {
  all: "Alle fünf · 79,46 GB",
  moss: "MOSS-Image Base · 13,01 GB",
  qwen: "Qwen-Image 2.1 · 14,24 GB",
  sdxl: "SDXL Base 1.0 · 6,94 GB",
  krea: "Krea 2 Turbo · 18,99 GB",
  kroma: "Kroma 0.3.1 Turbo OPD · 31,78 GB",
};
type Job = {
  key?: string;
  action?: string;
  files?: number;
  id: string;
  phase: string;
  link: string;
  choices: FileOption[];
  selected?: FileOption;
  reason?: string;
  filename?: string;
};
type Snapshot = {
  ready?: string[];
  online: boolean;
  job: Job | null;
  pairing?: "available" | "paired" | "managed";
};
const finalStates = [
  "failed",
  "installed",
  "present",
  "unknown",
  "verified",
  "saved",
];

export function ModelImport({
  initial,
  onDismiss,
}: {
  initial?: string;
  onDismiss?: () => void;
}) {
  const de = useLanguage().sprache === "de";
  const l = (g: string, e: string) => (de ? g : e);
  const [open, setOpen] = useState(initial !== undefined);
  const [link, setLink] = useState(initial ?? "");
  const [status, setStatus] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState({ id: "", sha: "", folder: "" });
  const [model, setModel] = useState("moss");
  const [accept, setAccept] = useState(false);
  const [copied, setCopied] = useState(false);
  const command = podCommand(window.location.hostname);
  const [pairId, setPairId] = useState("");
  const [consent, setConsent] = useState("");
  const lock = useRef(false);
  const job = status?.job;
  const done = job && finalStates.includes(job.phase);
  const chosen =
    job?.choices.find(
      (c) => selection.id === job.id && c.sha256 === selection.sha,
    ) ?? job?.choices[0];
  const folder = job?.id === selection.id ? selection.folder : chosen?.folder;
  const fingerprint = [job?.id, chosen?.sha256, folder].join("/");
  async function send(op: string, data: Record<string, unknown> = {}) {
    if (lock.current) return;
    lock.current = true;
    if (op !== "status") setBusy(true);
    try {
      const next = await api<Snapshot>("/model-import/owner", {
        body: { op, ...data },
        signal: AbortSignal.timeout(12000),
      });
      if (!next || typeof next.online !== "boolean") throw Error();
      if (op === "bundle" || op === "template") setAccept(false);
      if (op === "pair" || op === "disconnect") setPairId("");
      setStatus(next);
      setError("");
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setError(
        code === "HTTP 400"
          ? l(
              "Öffentlichen Modelllink ohne Zugangsdaten prüfen.",
              "Check the public model URL. Do not include credentials.",
            )
          : code === "HTTP 503"
            ? l(
                "Import ist noch nicht eingerichtet.",
                "Import is not configured.",
              )
            : code === "HTTP 403"
              ? l(
                  "Import durch die aktuelle Richtlinie gesperrt.",
                  "Import blocked by policy.",
                )
              : l(
                  "Status unklar. Vor einem neuen Auftrag aktualisieren.",
                  "Unknown status. Refresh before submitting another request.",
                ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!open) return;
    void send("status");
    const timer = setInterval(() => {
      if (!document.hidden) void send("status");
    }, 5000);
    return () => clearInterval(timer);
  }, [open]);
  const labels: Record<string, string> = {
    verified: l(
      "Dateien geprüft und gespeichert.",
      "Files saved and verified.",
    ),
    saved: l(
      "Leere Vorlage gespeichert. In ComfyUI unter Workflows öffnen und dort den Text eingeben.",
      "Blank template saved. Open Workflows in ComfyUI and enter the prompt there.",
    ),
    requested: l("Warte auf den Pod…", "Waiting for Pod…"),
    inspecting: l("Dateiliste wird geprüft…", "Checking files…"),
    review: l("Datei und Ziel prüfen", "Review file and destination"),
    approved: l("Freigegeben", "Approved"),
    installing:
      job?.action === "template"
        ? l("ComfyUI prüft den Auftrag…", "Checking the ComfyUI request…")
        : l("Download und Prüfung laufen…", "Downloading and verifying…"),
    publishing: l("Speichere Datei…", "Saving file…"),
    installed: l(
      "Datei installiert. In ComfyUI die Modellliste aktualisieren.",
      "File installed. Refresh the model list in ComfyUI.",
    ),
    present: l(
      "Bereits vorhanden und geprüft.",
      "Already present and verified.",
    ),
    unknown: l(
      "Status unklar. Zuerst auf dem Pod nachsehen.",
      "Unknown status. Check the Pod first.",
    ),
    failed: l("Import angehalten.", "Import stopped."),
    storage: l(
      "Speicherplatz oder Schreibrechte prüfen.",
      "Check disk space and permissions.",
    ),
    integrity: l(
      "Dateigröße, Prüfsumme oder Dateiformat stimmt nicht.",
      "Size, hash or format mismatch.",
    ),
    unsupported: l(
      "Keine passende öffentliche Einzeldatei mit Prüfsumme.",
      "No compatible public single file with a checksum.",
    ),
    conflict: l(
      "Vorhandene Datei bleibt unverändert.",
      "An existing file has been left untouched.",
    ),
    source: l(
      "Quelle oder Weiterleitung nicht freigegeben.",
      "Source or redirect unavailable.",
    ),
    blocked: l("Aktion gesperrt.", "Action blocked."),
    invalid: l("Daten nicht lesbar.", "Invalid data."),
    connection: l("Verbindung unterbrochen.", "Disconnected."),
  };
  return (
    <>
      {initial === undefined && (
        <Button variant="outline" type="button" onClick={() => setOpen(true)}>
          {l("ComfyUI · Bildmodelle", "ComfyUI · Image models")}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) onDismiss?.();
        }}
      >
        <DialogContent className="w-[94vw] max-w-lg max-h-[85dvh] overflow-y-auto break-words">
          <DialogTitle>ComfyUI · {l("Bildmodell", "Image model")}</DialogTitle>
          <DialogDescription>
            {l(
              "Öffentlicher Link von Hugging Face oder Civitai. Nur einzelne Safetensors-Dateien. Der Pod muss bereits laufen und kann Kosten verursachen.",
              "Public Hugging Face or Civitai URL. Single safetensors files only. A running Pod is required and may incur costs.",
            )}
          </DialogDescription>
          <div className="min-w-0 space-y-3 text-sm">
            {error && <div role="alert">{error}</div>}
            {status?.pairing === "available" && (
              <div className="space-y-2">
                <p>
                  {l(
                    "Nur die öffentliche Kennung aus deinem eigenen Pod-Terminal einfügen. Kein API-Schlüssel. Die Verbindung endet spätestens nach 12 Stunden oder beim Serverneustart.",
                    "Paste the public fingerprint from your own Pod terminal only. No API key. Pairing ends after 12 hours or on a server restart.",
                  )}
                </p>
                {command && (
                  <div>
                    <p>
                      {l(
                        "Im privaten RunPod-Terminal einmal ausführen. Erst den Zielserver am Befehlsende prüfen.",
                        "Run once in your private Pod terminal. Check the destination server at the end first.",
                      )}
                    </p>
                    <textarea
                      rows={3}
                      className="w-full rounded-lg bg-muted p-2 text-xs"
                      aria-label="RunPod"
                      readOnly
                      value={command}
                      onFocus={(e) => e.target.select()}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(command);
                          setCopied(true);
                        } catch {
                          setCopied(false);
                          setError(
                            l(
                              "Befehl oben markieren und kopieren.",
                              "Select and copy the command above.",
                            ),
                          );
                        }
                      }}
                    >
                      {copied
                        ? l("Kopiert", "Copied")
                        : l("Pod-Befehl kopieren", "Copy Pod command")}
                    </Button>
                  </div>
                )}
                <Input
                  aria-label="Pod fingerprint"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={l("Öffentliche Kennung", "Public fingerprint")}
                  maxLength={70}
                  value={pairId}
                  onChange={(e) => setPairId(e.target.value.trim())}
                />
                <Button
                  type="button"
                  disabled={busy || !/^[a-f0-9]{64}$/.test(pairId)}
                  onClick={() =>
                    void send("pair", { fingerprint: pairId, confirm: true })
                  }
                >
                  {l("Pod verbinden", "Connect Pod")}
                </Button>
              </div>
            )}
            {status?.online && (
              <strong role="status">
                {l("Pod verbunden", "Pod connected")}
              </strong>
            )}
            {status?.pairing === "paired" && (!job || done) && (
              <Button
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() => void send("disconnect")}
              >
                {l("Verbindung trennen", "Disconnect Pod")}
              </Button>
            )}
            {status && !status.online && (
              <p>{l("Kein aktiver Pod verbunden.", "No connected Pod.")}</p>
            )}
            {job && (
              <div className="space-y-2 break-all rounded-xl bg-muted p-3">
                <strong role="status">
                  {labels[job.phase]}{" "}
                  {job.reason === "unsupported" && job.action === "template"
                    ? l(
                        " Vorlage nicht kompatibel. ComfyUI-Knoten und Modellliste prüfen.",
                        " Incompatible template. Check ComfyUI nodes and model list.",
                      )
                    : job.reason && labels[job.reason]}
                </strong>
                <p>{job.key ? profileNames[job.key] : job.link}</p>
                {job.action === "bundle" && !done && (
                  <p>
                    {job.files ?? 0} /{" "}
                    {job.key === "all" ? 11 : job.key === "sdxl" ? 1 : 3}{" "}
                    {l("Dateien", "files")}
                  </p>
                )}
                {job.selected && (
                  <p>
                    {job.selected.name} <ArrowRight size={14} className="inline-block align-middle" aria-hidden="true" /> {job.selected.folder}/lukas/
                    {job.filename}
                  </p>
                )}
                {job.phase === "review" && chosen && (
                  <>
                    <label className="block">
                      {l("Datei", "File")}
                      <select
                        className="block w-full rounded-lg bg-background p-2"
                        value={chosen.sha256}
                        onChange={(e) => {
                          const file = job.choices.find(
                            (c) => c.sha256 === e.target.value,
                          )!;
                          setSelection({
                            id: job.id,
                            sha: file.sha256,
                            folder: file.folder,
                          });
                          setConsent("");
                        }}
                      >
                        {job.choices.map((c) => (
                          <option key={c.sha256} value={c.sha256}>
                            {c.name} · {c.revision.slice(0, 10)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p>
                      {chosen.name} · {(chosen.bytes / 2 ** 30).toFixed(3)} GiB
                    </p>
                    <p className="text-xs">
                      Revision {chosen.revision}
                      <br />
                      SHA-256 {chosen.sha256}
                    </p>
                    <label className="block">
                      {l("Zielordner prüfen", "Check destination")}
                      <select
                        className="block w-full rounded-lg bg-background p-2"
                        value={folder}
                        onChange={(e) => {
                          setSelection({
                            id: job.id,
                            sha: chosen.sha256,
                            folder: e.target.value,
                          });
                          setConsent("");
                        }}
                      >
                        {[
                          "checkpoints",
                          "loras",
                          "diffusion_models",
                          "vae",
                          "text_encoders",
                        ].map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-start gap-2 break-normal py-2">
                      <input
                        type="checkbox"
                        className="size-5 shrink-0"
                        checked={consent === fingerprint}
                        onChange={(e) =>
                          setConsent(e.target.checked ? fingerprint : "")
                        }
                      />
                      {l(
                        "Quelle, Lizenz und Zielordner geprüft. Diese Datei installieren.",
                        "I checked the source, license and destination. Install this file.",
                      )}
                    </label>
                    <Button
                      type="button"
                      disabled={
                        busy ||
                        !!error ||
                        !status?.online ||
                        consent !== fingerprint
                      }
                      onClick={() =>
                        void send("approve", {
                          id: job.id,
                          sha256: chosen.sha256,
                          folder,
                          confirm: true,
                        })
                      }
                    >
                      {l("Installieren", "Install")}
                    </Button>
                  </>
                )}
                {!done && job.phase !== "publishing" && (
                  <Button
                    type="button"
                    className="ml-1"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void send("cancel", { id: job.id })}
                  >
                    {l("Abbrechen", "Cancel")}
                  </Button>
                )}
              </div>
            )}
            {status?.online && (!job || done) && (
              <div className="space-y-3 rounded-xl border p-3">
                <label className="block font-medium">
                  {l("Modell auswählen", "Select model")}
                  <select
                    className="block w-full bg-background rounded-lg p-2 text-base"
                    value={model}
                    onChange={(e) => {
                      setModel(e.target.value);
                      setAccept(false);
                    }}
                  >
                    {Object.entries(profileNames).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}{status.ready?.includes(id) ? l(" (bereit)", " (ready)") : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {status.ready?.includes(model) ? (
                  <>
                    <p className="flex items-center gap-2"><CircleCheck size={16} aria-hidden="true" />{l("Modell bereit", "Model ready")}</p>
                    <p>
                      {l(
                        "Bildtext direkt in ComfyUI eingeben. Hier werden nur Modellname und Status übertragen.",
                        "Enter your prompt directly in ComfyUI. Only the model selection and status are exchanged here.",
                      )}
                    </p>
                    <Button
                      type="button"
                      disabled={busy || !!error}
                      onClick={() =>
                        void send("template", { key: model, confirm: true })
                      }
                    >
                      {l(
                        "Leere Vorlage in ComfyUI speichern",
                        "Save blank template in ComfyUI",
                      )}
                    </Button>
                  </>
                ) : (
                  <>
                    <p>
                      {l(
                        "Krea und Kroma teilen sich 5,50 GB. Die fünf Pakete benötigen zusammen 79,46 GB. Nur Dateien werden installiert.",
                        "Krea and Kroma share 5.50 GB. All five packs use 79.46 GB. Installs data files only.",
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries({
                        moss: "Comfy-Org/MOSS-Image",
                        sdxl: "stabilityai/stable-diffusion-xl-base-1.0",
                        krea: "Comfy-Org/Krea-2",
                        kroma: "lodestones/Kroma",
                        qwen: "Comfy-Org/Qwen-Image-2.1",
                      })
                        .filter(
                          ([id]) =>
                            model === "all" ||
                            id === model ||
                            (model === "kroma" && id === "krea"),
                        )
                        .map(([id, path]) => (
                          <a
                            key={id}
                            className="underline"
                            target="_blank"
                            rel="noopener noreferrer"
                            href={"https://huggingface.co/" + path}
                          >
                            {l("Lizenz", "License")} · {id}
                          </a>
                        ))}
                    </div>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={accept}
                        onChange={(e) => setAccept(e.target.checked)}
                      />
                      {l(
                        "Lizenz geprüft. Download und GPU-Laufzeit freigeben.",
                        "License reviewed. Approve this download and billed GPU time.",
                      )}
                    </label>
                    <Button
                      type="button"
                      disabled={!accept || busy || !!error}
                      onClick={() =>
                        void send("bundle", { key: model, confirm: true })
                      }
                    >
                      {l(
                        "Paket installieren oder prüfen",
                        "Install or verify pack",
                      )}
                    </Button>
                  </>
                )}
                <p className="text-muted-foreground">
                  {l(
                    "Oder eigenen Modelllink prüfen",
                    "Or check a custom model link",
                  )}
                </p>
              </div>
            )}
            {status?.pairing !== "available" && (!job || done) && (
              <>
                <Input
                  type="url"
                  aria-label="Modell-URL"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={link}
                  placeholder="https://huggingface.co/…"
                  maxLength={600}
                  onChange={(e) => setLink(e.target.value)}
                />
                {link.trim() && !validLink(link.trim()) && (
                  <p role="alert">
                    {l(
                      "Nur öffentliche Modelllinks ohne Zugangsdaten einfügen.",
                      "Only paste public model links without credentials.",
                    )}
                  </p>
                )}
                <Button
                  type="button"
                  disabled={
                    busy ||
                    !status?.online ||
                    !validLink(link.trim()) ||
                    !!error
                  }
                  onClick={() => void send("inspect", { link: link.trim() })}
                >
                  {l("Link prüfen", "Check link")}
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => void send("status")}
            >
              {l("Aktualisieren", "Refresh")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
