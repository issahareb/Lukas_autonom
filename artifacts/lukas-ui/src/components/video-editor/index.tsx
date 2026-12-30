// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useState } from "react";
import { Scissors } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useLanguage } from "@/lib/i18n";
const Editor = lazy(() => import("./editor"));

export function CutButton({
  film,
}: {
  film?: {
    url: string;
    name: string;
    origin: import("../motion-film").FilmOrigin;
  };
}) {
  const [open, setOpen] = useState(false),
    [changed, setChanged] = useState(false);
  const [discard, ask] = useState(false);
  const de = useLanguage().sprache === "de";
  const label = film
    ? de
      ? "Film bearbeiten"
      : "Edit film"
    : de
      ? "Video schneiden"
      : "Edit video";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && changed) {
          ask(true);
          return;
        }
        ask(false);
        setOpen(next);
        setChanged(false);
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium"
          title={label}
          aria-label={label}
        >
          <Scissors size={17} />
          {!film && label}
        </button>
      </DialogTrigger>
      <DialogContent
        className="w-[min(100%,65rem)] max-w-none max-h-[96dvh] overflow-y-auto p-4 sm:p-6 block"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle className="mb-1 mr-8">
          {de ? "Videoschnitt" : "Video editor"}
        </DialogTitle>
        <DialogDescription className="mb-4">
          {de
            ? "Lokal im Browser · Originaldateien bleiben unverändert"
            : "In this browser · Your original files stay untouched"}
        </DialogDescription>
        {discard && (
          <div
            role="alert"
            className="sticky top-0 z-10 rounded-xl bg-background border p-3 shadow-lg"
          >
            <p>
              {de
                ? "Editor schließen? Ungesicherte Schnitte gehen verloren."
                : "Close editor? Unsaved edits will be lost."}
            </p>
            <div className="flex gap-3 flex-wrap mt-2">
              <button
                className="rounded-full border px-3 py-2"
                onClick={() => ask(false)}
              >
                {de ? "Weiter bearbeiten" : "Keep editing"}
              </button>
              <button
                className="rounded-full border px-3 py-2 text-destructive"
                onClick={() => {
                  ask(false);
                  setOpen(false);
                  setChanged(false);
                }}
              >
                {de ? "Schließen" : "Close editor"}
              </button>
            </div>
          </div>
        )}
        <Suspense
          fallback={<p>{de ? "Editor wird geladen …" : "Loading editor…"}</p>}
        >
          <Editor film={film} onChange={setChanged} de={de} />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}
