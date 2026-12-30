// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./chat-files.css";
import { useEffect, useRef, useState } from "react";
import { Download, File as FileIcon, FileText, Film, ImageIcon, Loader2, X } from "lucide-react";
import { useT } from "@/lib/i18n";

export type FileKind = "image" | "pdf" | "text" | "video" | "other";
export type ChatFile = {
  id: number | string;
  filename: string;
  sizeBytes: number;
  kind: FileKind;
  /** Address from the server. It is signed and expires, see attachment-link.ts. */
  url?: string;
  /** The chosen file itself, visible before and without a transfer. */
  preview?: string;
};

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const icons = { image: ImageIcon, video: Film, pdf: FileText, text: FileText, other: FileIcon };
const kinds: [FileKind, RegExp][] = [
  ["image", /\.(?:png|jpe?g|gif|webp|hei[cf]|avif|bmp)$/i],
  ["video", /\.(?:mp4|mov|webm|avi|mkv|m4v)$/i],
  ["pdf", /\.pdf$/i],
  ["text", /\.(?:txt|md|csv|tsv|json|log|ya?ml|svg)$/i],
];

export function fileKind(file: File): FileKind {
  if (file.type === "image/svg+xml") return "text";
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return kinds.find(([, ending]) => ending.test(file.name))?.[0] ?? "other";
}

/** A message of files alone is stored with this text. On the screen the files speak for themselves. */
export const isFilesOnly = (text: string) => /^\((?:Datei angehängt|File attached)\)$/.test(text.trim());

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const ending = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toUpperCase();
const address = (file: ChatFile) => file.preview ?? (file.url && `${BASE}${file.url}`);

function FileLabel({ file }: { file: ChatFile }) {
  const Icon = icons[file.kind];
  return <>
    <span className="datei-zeichen" data-art={file.kind}><Icon size={19} aria-hidden="true" /></span>
    <span className="datei-text"><strong>{file.filename}</strong><small>{[ending(file.filename), size(file.sizeBytes)].filter(Boolean).join(" · ")}</small></span>
  </>;
}

/** A picture fills the screen. Escape, the button or a tap beside it closes it again. */
function PictureView({ file, onClose }: { file: ChatFile; onClose: () => void }) {
  const t = useT();
  const window_ = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = window_.current; if (el && !el.open) el.showModal(); }, []);
  return (
    <dialog ref={window_} className="bild-gross" aria-label={file.filename} onClose={onClose}
      onClick={e => { if (e.target instanceof Element && !e.target.closest("img, a")) window_.current?.close(); }}>
      <div className="bild-gross-leiste">
        <span>{file.filename}</span>
        <a href={address(file)} download={file.filename} aria-label={t("Download")} title={t("Download")}><Download size={20} aria-hidden="true" /></a>
        <button type="button" onClick={() => window_.current?.close()} aria-label={t("Close")} title={t("Close")}><X size={21} aria-hidden="true" /></button>
      </div>
      <img src={address(file)} alt={file.filename} />
    </dialog>
  );
}

/** The files of one message. A type the browser cannot show becomes a card with its name. */
export function MessageFiles({ files, own, onExpired, onSized }: { files: ChatFile[]; own?: boolean; onExpired?: () => void; onSized?: () => void }) {
  const t = useT();
  const [open, setOpen] = useState<ChatFile["id"] | null>(null);
  const [broken, setBroken] = useState<Record<string, string>>({});
  const shown = files.find(file => file.id === open);
  const unusable = (file: ChatFile) => { setBroken(all => ({ ...all, [file.id]: address(file) ?? "" })); if (!file.preview) onExpired?.(); };
  const visible = (file: ChatFile) => address(file) !== undefined && broken[file.id] !== address(file);
  const pictures = files.filter(file => file.kind === "image" && visible(file));
  const others = files.filter(file => !pictures.includes(file));
  return (
    <div className="nachricht-dateien" data-eigen={own || undefined}>
      {pictures.length > 0 && <div className="datei-bilder" data-einzeln={pictures.length === 1 || undefined}>
        {pictures.map(file => (
          <button key={file.id} type="button" onClick={() => setOpen(file.id)} aria-label={t("Open {v1}", { v1: file.filename })}>
            <img src={address(file)} alt={file.filename} onLoad={onSized} onError={() => unusable(file)} />
          </button>
        ))}
      </div>}
      {others.map(file => file.kind === "video" && visible(file)
        // The time in the address makes Safari show the first frame instead of an empty box.
        ? <video key={file.id} className="datei-video" src={`${address(file)}#t=0.001`} controls playsInline preload="metadata" aria-label={file.filename} onLoadedMetadata={onSized} onError={() => unusable(file)} />
        : address(file) ? <a key={file.id} className="datei-karte" href={address(file)} download={file.filename}><FileLabel file={file} /></a>
        : <span key={file.id} className="datei-karte"><FileLabel file={file} /></span>)}
      {shown && <PictureView file={shown} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Files that wait in the message bar. Those without a server number are still on their way. */
export function DraftFiles({ files, onRemove }: { files: ChatFile[]; onRemove: (id: number) => void }) {
  const t = useT();
  const [broken, setBroken] = useState<string[]>([]);
  if (!files.length) return null;
  return (
    <ul className="leiste-dateien" aria-label={t("Attached files")}>
      {files.map(file => {
        const source = address(file);
        const picture = file.kind === "image" && source && !broken.includes(source);
        const id = file.id;
        return (
          <li key={id} data-bild={picture || undefined} aria-busy={typeof id === "string" || undefined}>
            {picture
              ? <img src={source} alt={file.filename} title={file.filename} onError={() => setBroken(all => [...all, source])} />
              : <FileLabel file={file} />}
            {typeof id === "number"
              ? <button type="button" onClick={() => onRemove(id)} aria-label={t("Remove {v1}", { v1: file.filename })}><X size={14} aria-hidden="true" /></button>
              : <span className="datei-laedt" role="status" aria-label={t("uploading…")}><Loader2 size={18} aria-hidden="true" /></span>}
          </li>
        );
      })}
    </ul>
  );
}
