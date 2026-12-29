// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { ModelImport } from "./model-import";

const preference = "lukas.studio.pod.v1";
export function studioTarget(id: string) {
  if (!/^[a-z0-9]{12,24}$/.test(id)) return "";
  return "https://" + id + "-8188.proxy.runpod.net/lukas-studio-v1/index.html";
}
function saved() {
  try {
    const id = localStorage.getItem(preference) ?? "";
    return studioTarget(id) ? id : "";
  } catch {
    return "";
  }
}
export function initialPod() {
  const supplied = /^#pod=([a-z0-9]{12,24})$/.exec(location.hash)?.[1];
  // An incoming link must never replace a previously chosen Pod.
  return saved() || supplied || "";
}
export function PodStudio({ onCloud }: { onCloud: () => void }) {
  const de = useLanguage().sprache === "de";
  const l = (g: string, e: string) => (de ? g : e);
  const [id, setId] = useState(initialPod);
  const url = studioTarget(id);
  const [editing, setEditing] = useState(!url);
  function remember() {
    try {
      localStorage.setItem(preference, id);
    } catch {
      /* usable without local storage */
    }
    if (location.hash.startsWith("#pod="))
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
    setEditing(false);
  }
  return (
    <div className="space-y-5">
      <article className="rounded-3xl border bg-card p-5 space-y-4">
        <div className="inline-flex items-center gap-2 text-sm">
          <ShieldCheck size={18} />
          {l("Eigener RunPod", "Your RunPod")}
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">
          {l("Bildstudio", "Image studio")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {l(
            "Modell wählen, Bilder gestalten, überarbeiten und speichern. Die Bildoberfläche öffnet sich direkt auf deinem Pod. Dort bleiben Bildtexte und Bilder außerhalb der Cloud-App.",
            "Choose a model, create, edit and save images. The editor opens on your Pod. Prompts and images stay outside the cloud app.",
          )}
        </p>
        {editing ? (
          <label className="block space-y-2">
            <span className="text-sm">
              {l(
                "Eigene Pod-ID aus RunPod · kein Passwort",
                "Your RunPod ID · no password",
              )}
            </span>
            <Input
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              value={id}
              onChange={(e) => setId(e.target.value.trim())}
              placeholder="Pod ID"
              maxLength={24}
            />
          </label>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="break-all font-mono text-sm">{id}</span>
            <Button
              variant="outline"
              type="button"
              onClick={() => setEditing(true)}
            >
              {l("Ändern", "Change")}
            </Button>
          </div>
        )}
        {url ? (
          <>
            <p className="text-sm text-muted-foreground">
              {l(
                "Prüfe die ID vor dem Öffnen. Melde dich nur auf deinem eigenen Pod an. GPU-Laufzeit kann Kosten verursachen.",
                "Check the ID before opening. Only sign in on your own Pod. GPU time may incur costs.",
              )}
            </p>
            <Button asChild className="w-full min-h-12">
              <a
                href={url}
                onClick={remember}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {l("Bildstudio öffnen", "Open image studio")}
                <ExternalLink size={16} />
              </a>
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {l(
              "Das L.U.K.A.S.-Bildstudio muss auf dem Pod eingerichtet sein.",
              "L.U.K.A.S. image studio must already be installed on the Pod.",
            )}
          </p>
        )}
      </article>
      <div className="flex gap-2 flex-wrap">
        <ModelImport />
        <Button variant="ghost" type="button" onClick={onCloud}>
          {l("Cloud-Studio öffnen", "Open cloud studio")}
        </Button>
      </div>
    </div>
  );
}
