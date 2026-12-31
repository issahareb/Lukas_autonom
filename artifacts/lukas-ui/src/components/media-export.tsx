// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowDownToLine, Loader2, Share, Upload, X } from "lucide-react";
import { currentLocale, useT } from "@/lib/i18n";
import "./media-export.css";

type Target = "original" | "mp3" | "mp4" | "m4a";
type Selection = {
  source: { url: string } | { attachmentId: number; conversationId: number };
  label: string;
  format: Target;
  direct: boolean;
};

// No external player or thumbnail is loaded while pasting. Only match
// actual post URLs, not profiles, login pages or look-alike hostnames.
function videoPost(page: URL) {
  const host = page.hostname.replace(/^(?:www|mobile|m)\./, "");
  const path = page.pathname;
  if (host === "twitter.com" || host === "x.com") return /^\/(?:[\w]+|i\/web)\/status\/\d{1,24}(?:\/video\/1)?\/?$/.test(path);
  if (host === "instagram.com" || host === "instagr.am") return /^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/[\w-]+\/?$/.test(path);
  if (host === "youtu.be") return /^\/[\w-]{11}\/?$/.test(path);
  if (host === "youtube.com" || host === "youtube-nocookie.com")
    return (path === "/watch" && page.searchParams.getAll("v").length === 1 && /^[\w-]{11}$/.test(page.searchParams.get("v") ?? "")) || /^\/(?:shorts|embed|live)\/[\w-]{11}\/?$/.test(path);
  if (host === "tiktok.com") return /^\/(?:@[^/]+\/video\/\d+|t\/[\w-]+)\/?$/.test(path);
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com") return /^\/[\w-]+\/?$/.test(path);
  if (host === "vimeo.com") return /^\/\d+\/?$/.test(path);
  return false;
}

const sites = ["twitter.com", "x.com", "instagram.com", "instagr.am", "youtu.be", "youtube.com", "youtube-nocookie.com", "tiktok.com", "vm.tiktok.com", "vt.tiktok.com", "vimeo.com"]
  .flatMap((name) => [name, "www." + name, "m." + name, "mobile." + name]);
const part = (text: string) => encodeURIComponent(text).replaceAll("%40", "@");

// The address of the link is put together again: the site comes from the list above, everything
// after it is encoded. So nothing typed can become another kind of address.
export function sourceLink(link: string): string | undefined {
  const page = new URL(link);
  const site = sites.find((name) => name === page.hostname);
  if (!site || !videoPost(page)) return undefined;
  const place = page.pathname.split("/").map((text) => part(text)).join("/");
  const search = [...page.searchParams].map(([name, value]) => part(name) + "=" + part(value)).join("&");
  return "https://" + site + place + (search && "?" + search);
}

// Only the visible owner composer can start an export. Never scan messages,
// replies, tool output or an automatically resumed approval for executable URLs.
export function mediaSelection(
  text: string,
  id: number | null,
  files: { id: number; filename: string; kind: string }[],
): Selection | null {
  if (!id || text.length > 10000) return null;
  const links = text.match(/https?:\/\/[^\s<>"\u201c\u201d]+/gi) ?? [];
  if (links.length > 1 || (links.length && files.length)) return null;
  const words = (links.length ? text.replace(links[0]!, "") : text).trim();
  const match = words.match(/\b(mp3|m4a|mp4)\b/i);
  const format = (match?.[1]?.toLowerCase() ?? "original") as Target;
  const command =
    /\b(?:download\w*|convert\w*|extract\w*|save|herunterlad\w*|runterlad\w*|umwandel\w*|konvertier\w*|speicher\w*|export\w*|extrahier\w*|(?:herunter|runter))\b/i.test(
      words,
    );
  const short =
    !!match && /^(?:als|in|to|as|please|bitte)?\s*(mp3|mp4|m4a)[\s.!?]*(please|bitte)?[.!?]*$/i.test(words);
  // A retry only applies to one explicit media URL in the current draft.
  // Never recover a URL or a format from an earlier conversation turn.
  const retry =
    links.length === 1 &&
    /^(?:bitte\s+)?(?:probier(?:e)?(?:\s+es)?|versuch(?:e)?(?:\s+es)?)\s+noch\s*mal[.!?]*$|^(?:please\s+)?(?:try\s+again|retry)[.!?]*$/i.test(
      words,
    );
  const direct =
    words.length < 250 &&
    (command || short || retry) &&
    !/\b(?:nicht|kein\w*|nie|ohne|statt|never|avoid|no|not|don.t|do\s+not|erklär\w*|analys\w*|summari\w*|explain|how|why|warum|wie)\b/i.test(
      words,
    );
  if (files.length === 1 && files[0].kind === "video" && /^original$/i.test(words))
    return {
      source: { conversationId: id, attachmentId: files[0].id },
      label: files[0].filename,
      format: "original",
      direct: true,
    };
  if (!direct && words) return null;
  if (
    !match &&
    !/\b(?:reels?|videos?|audio|clips?|musikvideo|media|medien|tonspur|soundtrack|filme?)\b/i.test(words) &&
    /\b(?:pdf|documents?|dokument\w*|csv|excel|zip|files?|datei\w*|images?|bilder?|fotos?|photos?)\b/i.test(words)
  )
    return null;
  if (files.length === 1 && files[0].kind === "video")
    return {
      source: { conversationId: id, attachmentId: files[0].id },
      label: files[0].filename,
      format: match ? format : "mp3",
      direct,
    };
  if (links.length !== 1) return null;
  try {
    const raw = links[0]!.replace(/[,.!)\]]+$/, "");
    const page = new URL(raw);
    if (page.username || page.password || page.protocol !== "https:" || page.port || raw.length > 8192) return null;
    const post = videoPost(page);
    if (
      !match &&
      !post &&
      !/\.(mp3|mp4|m4a|webm|mov|avi|mkv|wav|flac|ogg)$/i.test(page.pathname) &&
      !/\b(?:reels?|videos?|audio|clips?|media|medien|tonspur|filme?)\b/i.test(words)
    )
      return null;
    return { source: { url: raw }, label: page.hostname, format: post && !words ? "mp4" : format, direct };
  } catch {
    return null;
  }
}

const errors: Record<string, string> = {
  SOURCE_BLOCKED: "Use a public HTTPS link without login details or a custom port.",
  SOURCE_MISSING: "This file is unavailable or the link has expired.",
  SOURCE_BUSY: "The site is limiting downloads. Try again later.",
  SOURCE_DENIED: "The site did not allow this download. Upload your own video instead.",
  PAGE_RESTRICTED: "This video has playback or export restrictions. Use an authorized original file.",
  NO_DIRECT_TRACK: "YouTube did not provide a usable direct file for this format.",
  NO_ORIGINAL: "The video and audio are separate. Choose MP4 to combine them or MP3 or M4A for audio.",
  PAGE_UNAVAILABLE: "No accessible media file on this page. Use a direct file link or upload your own video.",
  SOURCE_FAILED: "Could not reach the media source. Check the link or upload the video.",
  INVALID_MEDIA: "The file could not be decoded. Try a complete video or audio file.",
  INCOMPLETE: "The media is incomplete. No file was saved.",
  MEDIA_LIMIT: "The media exceeds the limits. Use a smaller file up to 128 MiB and 10 minutes.",
  NO_AUDIO: "This video has no audio track. Choose MP4 or the original.",
  NO_VIDEO: "This file contains no video. Choose MP3 or M4A.",
  NO_ENCODER: "FFmpeg and FFprobe are required on the server.",
  STOPPED: "The emergency stop is active.",
  NOT_FOUND: "This video is no longer available as a draft in this chat.",
  BUSY: "Media processing is busy. Please try again shortly.",
  TIMEOUT: "The export timed out. Try a shorter clip.",
  STORAGE: "The server has too little temporary space.",
  AUTH: "Please sign in again to export media.",
};
const failure = "The file could not be prepared. Your draft is still here.";
type Result = { file: File; href: string };
const formats: Target[] = ["mp3", "m4a", "mp4", "original"];
const base = import.meta.env.BASE_URL.replace(/\/$/, "");

export function MediaExport({
  selection,
  headers,
  action,
  onChat,
  onDone,
  onLocked,
  onVideo,
  onReview,
}: {
  selection: Selection;
  headers: () => Record<string, string>;
  action: RefObject<HTMLButtonElement | null>;
  onChat: () => void;
  onDone: () => void;
  onLocked: (value: boolean) => void;
  onReview: (file: File) => void;
  onVideo: (files: FileList, format: Target) => void;
}) {
  const t = useT();
  const [format, setFormat] = useState(selection.format);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offerUpload, setOfferUpload] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      running.current?.abort();
    },
    [],
  );
  useEffect(() => {
    onLocked(busy || !!result);
    return () => onLocked(false);
  }, [busy, result, onLocked]);
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.href);
    },
    [result],
  );

  async function start() {
    if (running.current || result) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setOfferUpload(false);
    setError("");
    try {
      const res = await fetch(base + "/api/media/export", {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ ...selection.source, format, authorized: true }),
        signal: controller.signal,
        redirect: "error",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const code = res.status === 401 ? "AUTH" : body?.code;
        if (!controller.signal.aborted) {
          setError(Object.hasOwn(errors, code) ? errors[code] : failure);
          setOfferUpload(
            "url" in selection.source &&
              [
                "PAGE_UNAVAILABLE",
                "PAGE_RESTRICTED",
                "NO_DIRECT_TRACK",
                "NO_ORIGINAL",
                "SOURCE_DENIED",
                "SOURCE_BUSY",
                "SOURCE_MISSING",
                "SOURCE_FAILED",
                "INCOMPLETE",
                "INVALID_MEDIA",
              ].includes(code),
          );
        }
        return;
      }
      // A byte range can match its own Content-Length without being the whole export.
      if (res.status !== 200 || res.headers.has("content-range")) {
        void res.body?.cancel().catch(() => {});
        throw Error();
      }
      const filename = res.headers
        .get("content-disposition")
        ?.match(/^attachment; filename="(lukas-media\.[a-z0-9]{2,5})"$/)?.[1];
      const size = Number(res.headers.get("content-length"));
      const type = res.headers.get("content-type")?.split(";", 1)[0];
      if (
        !filename ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > 128 * 1024 * 1024 ||
        (format !== "original" && !filename.endsWith("." + format)) ||
        type !==
          { mp3: "audio/mpeg", mp4: "video/mp4", m4a: "audio/mp4", original: "application/octet-stream" }[format]
      )
        throw Error();
      const blob = await res.blob();
      if (blob.size !== size) throw Error();
      if (controller.signal.aborted) return;
      const file = new File([blob], filename, { type });
      setResult({ file, href: URL.createObjectURL(file) });
    } catch {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      running.current = null;
      setBusy(false);
    }
  }
  async function share(file: File) {
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") setError("Sharing failed. Use the download button.");
    }
  }

  const link = "url" in selection.source ? selection.source.url : undefined;
  const source = link ? sourceLink(link) : undefined;
  const size =
    result &&
    (result.file.size < 1048576
      ? Math.max(1, Math.round(result.file.size / 1024)) + " KB"
      : (result.file.size / 1048576).toLocaleString(currentLocale(), { maximumFractionDigits: 1 }) + " MB");
  return (
    <section className="media-export" aria-label={t("Media export")}>
      <div className="media-export-head">
        <span>{result ? result.file.name : selection.label}</span>
        {busy ? (
          <button type="button" onClick={() => running.current?.abort()}>
            {t("Cancel")}
          </button>
        ) : result ? (
          <button type="button" aria-label={t("Close export")} onClick={onDone}>
            <X size={17} />
          </button>
        ) : (
          <button type="button" onClick={onChat}>
            {t("Use chat instead")}
          </button>
        )}
      </div>
      {result?.file.type === "video/mp4" && (
        <video playsInline controls preload="metadata" className="media-export-preview" src={result.href} aria-label={t("Video preview")} />
      )}
      {result?.file.type.startsWith("audio/") && <audio controls preload="metadata" className="media-export-preview" src={result.href} />}
      {busy ? (
        <p role="status">
          <Loader2 size={16} className="animate-spin" />
          {t("Preparing file without a model…")}
        </p>
      ) : result ? (
        <div className="media-export-row">
          {link && result.file.type === "video/mp4" && (
            <button type="button" onClick={() => onReview(result.file)}>{t("Attach for Lukas to review")}</button>
          )}
          <a href={result.href} download={result.file.name}>
            <ArrowDownToLine size={17} />
            {t("Save file")} · {size}
          </a>
          {typeof navigator.share === "function" && navigator.canShare?.({ files: [result.file] }) && (
            <button type="button" onClick={() => void share(result.file)}>
              <Share size={16} />
              {t("Share file")}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="media-export-row">
            <select
              aria-label={t("Export format")}
              value={format}
              onChange={(event) => {
                setFormat(event.target.value as Target);
                setError("");
              }}
            >
              {formats.map((value) => (
                <option key={value} value={value}>
                  {value === "original" ? t("Original file") : value.toUpperCase()}
                </option>
              ))}
            </select>
            <button type="button" ref={action} onClick={() => void start()}>
              <ArrowDownToLine size={17} />
              {format === "original" ? t("Get file") : t("Create {format}", { format: format.toUpperCase() })}
            </button>
          </div>
          <p>{t("Only media you own or may download. No model call.")}</p>
          {link && <div className="media-export-source">
            {format === "mp4" && <span>{t("Preview and attach after export.")}</span>}
            {source && <a target="_blank" rel="noopener noreferrer" href={source}>{t("Watch at source")}</a>}
          </div>}
        </>
      )}
      {error && <p role="alert">{t(error)}</p>}
      {error && offerUpload && !busy && !result && (
        <>
          <label className="media-export-pick">
            <Upload size={16} aria-hidden="true" />
            {t("Choose your own video")}
            <input
              type="file"
              accept="video/*,.mov,.mp4,.m4v,.mkv,.webm,.avi"
              onChange={(event) => {
                const files = event.currentTarget.files;
                if (files?.length === 1) onVideo(files, format);
              }}
            />
          </label>
          <p>{t("Replaces the link with a private draft. Review it before exporting.")}</p>
        </>
      )}
    </section>
  );
}
