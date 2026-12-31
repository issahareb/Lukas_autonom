// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Parser } from "htmlparser2";
import type { MediaTarget } from "./media-conversion";
import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { MAX_VIDEO_BYTES } from "./media-capacity";
import { DestinationRejected, safeFetch } from "./network-guard";

export type ExportCode =
  | "SOURCE_BLOCKED"
  | "SOURCE_DENIED"
  | "SOURCE_MISSING"
  | "SOURCE_BUSY"
  | "SOURCE_FAILED"
  | "PAGE_UNAVAILABLE"
  | "PAGE_RESTRICTED"
  | "NO_DIRECT_TRACK"
  | "NO_ORIGINAL"
  | "INCOMPLETE"
  | "INVALID_MEDIA"
  | "MEDIA_LIMIT"
  | "NO_AUDIO"
  | "NO_VIDEO"
  | "NO_ENCODER"
  | "STOPPED"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "BUSY"
  | "TIMEOUT"
  | "STORAGE";

export class MediaError extends Error {
  constructor(public readonly code: ExportCode) {
    super(code);
  }
}

const pageLimit = 4 * 1024 * 1024;
function under(host: string, ...domains: string[]) {
  return domains.some((domain) => host === domain || host.endsWith("." + domain));
}

export function publicLink(raw: string, base?: URL): URL {
  // Parsing URL policy is separate from network access. safeFetch also pins DNS
  // and rejects local addresses, including configured internal allowlist entries.
  try {
    if (!raw || raw.length > 8192 || /[\u0000-\u0020\\]/.test(raw)) throw Error();
    const url = new URL(raw, base);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hostname.endsWith(".") ||
      url.href.length > 8192 ||
      under(
        url.hostname,
        "localhost",
        "local",
        "internal",
        "music.youtube.com",
        "spotify.com",
        "music.apple.com",
        "music.amazon.com",
      ) ||
      /^\/(?:playlist|music)(?:\/|$)/i.test(url.pathname) ||
      /\.(?:m3u8?|mpd|ism|pls)$/i.test(url.pathname)
    )
      throw Error();
    url.hash = "";
    return url;
  } catch {
    throw new MediaError("SOURCE_BLOCKED");
  }
}

type Source = "youtube" | "instagram" | "tiktok" | "x" | "other";
function platform(url: URL): Source {
  const host = url.hostname;
  if (under(host, "youtube.com", "youtu.be", "youtube-nocookie.com")) return "youtube";
  if (under(host, "instagram.com", "instagr.am")) return "instagram";
  if (under(host, "tiktok.com")) return "tiktok";
  if (under(host, "x.com", "twitter.com")) return "x";
  return "other";
}

function mediaHost(page: Source, host: string) {
  switch (page) {
    case "youtube":
      return under(host, "googlevideo.com");
    case "instagram":
      return under(host, "cdninstagram.com", "fbcdn.net", "instagram.com");
    case "x":
      return host === "video.twimg.com";
    case "tiktok":
      return under(
        host,
        "tiktokcdn.com",
        "tiktokcdn-us.com",
        "tiktokcdn-eu.com",
        "tiktokv.com",
        "tiktok.com",
        "byteoversea.com",
      );
    default:
      return true;
  }
}

// Only parse literal JSON published by the origin. No page code, player scripts,
// signature decoding, alternate clients, authenticated sessions or manifest fetching.
function playerJSON(script: string): unknown {
  const start = /(?:^|[\s;])(?:(?:(?:var|const|let)\s+)?ytInitialPlayerResponse|window(?:\.ytInitialPlayerResponse|\[["\x27]ytInitialPlayerResponse["\x27]\]))\s*=\s*(?=\{)/.exec(script);
  if (!start) return;
  const from = start.index + start[0].length;
  let depth = 0,
    quoted = false;
  for (let i = from; i < script.length; i++) {
    const c = script[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) return JSON.parse(script.slice(from, i + 1));
  }
  return undefined;
}

type Format = {
  url?: unknown;
  mimeType?: string;
  audioQuality?: string;
  signatureCipher?: unknown;
  cipher?: unknown;
  drmFamilies?: unknown;
  drmTrackType?: unknown;
  contentLength?: string;
  height?: number;
  bitrate?: number;
  audioTrack?: { audioIsDefault?: boolean };
};
type Player = {
  videoDetails?: {
    videoId?: string;
    isPrivate?: boolean;
    isLive?: boolean;
    isLiveContent?: boolean;
    isUnpluggedCorpus?: boolean;
  };
  playabilityStatus?: { status?: string };
  streamingData?: { formats?: Format[]; adaptiveFormats?: Format[]; licenseInfos?: unknown };
  microformat?: { playerMicroformatRenderer?: { category?: string } };
};
type SplitSource = { video: string; audio: string };
export type MediaInput = string | SplitSource;

function directFiles(formats: Format[] | undefined) {
  if (!Array.isArray(formats)) return [];
  return formats.flatMap((f) => {
    if (
      !f ||
      typeof f.mimeType !== "string" ||
      typeof f.url !== "string" ||
      f.signatureCipher != null ||
      f.cipher != null ||
      f.drmFamilies != null ||
      f.drmTrackType != null ||
      (f.contentLength != null && !/^[1-9]\d{0,15}$/.test(f.contentLength))
    )
      return [];
    try {
      const file = publicLink(f.url);
      if (!mediaHost("youtube", file.hostname)) return [];
      return [
        {
          url: file.href,
          type: f.mimeType.split(";")[0].trim().toLowerCase(),
          size: Number(f.contentLength ?? 0),
          sound: !!f.audioQuality,
          height: Number(f.height) || 0,
          preferred: f.audioTrack?.audioIsDefault === true,
          bitrate: Number(f.bitrate) || 0,
        },
      ];
    } catch {
      return [];
    }
  });
}

function youtubeId(page: URL) {
  if (under(page.hostname, "youtu.be")) return page.pathname.split("/")[1];
  return page.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1] ?? page.searchParams.get("v");
}
function youtubeSource(page: URL, script: string, target: MediaTarget): MediaInput | undefined {
  const info = playerJSON(script) as Player | undefined;
  const id = youtubeId(page);
  const video = info?.videoDetails,
    data = info?.streamingData;
  if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id) || !video || video.videoId !== id) return;
  if (
    video.isPrivate ||
    video.isLive ||
    video.isLiveContent ||
    video.isUnpluggedCorpus ||
    info?.playabilityStatus?.status !== "OK" ||
    info.microformat?.playerMicroformatRenderer?.category?.toLowerCase() === "music" ||
    data?.licenseInfos
  )
    throw new MediaError("PAGE_RESTRICTED");

  // Only complete, directly published files from this one player response.
  // An audio export never requires us to fetch a separate video track.
  const combined = directFiles(data?.formats)
    .filter((f) => f.type === "video/mp4" && f.sound)
    .sort((a, b) => b.height - a.height);
  const tracks = directFiles(data?.adaptiveFormats);
  const audio = tracks
    .filter((f) => f.type === "audio/mp4" || f.type === "audio/webm")
    .sort((a, b) => Number(b.preferred) - Number(a.preferred) || b.bitrate - a.bitrate);
  const videoOnly = tracks
    .filter((f) => !f.sound && (f.type === "video/mp4" || f.type === "video/webm"))
    .sort((a, b) => b.height - a.height);
  const whole = combined.find((f) => f.size <= MAX_VIDEO_BYTES);
  const sound = audio.find((f) => f.size <= MAX_VIDEO_BYTES);
  if ((target === "mp3" || target === "m4a") && sound) return sound.url;
  if (whole) return whole.url;
  if (target === "mp4" && sound) {
    const picture = videoOnly.find((f) => f.size + sound.size <= MAX_VIDEO_BYTES && f.url !== sound.url);
    if (picture) return { video: picture.url, audio: sound.url };
    if (videoOnly.some((f) => f.size + sound.size > MAX_VIDEO_BYTES)) throw new MediaError("MEDIA_LIMIT");
  }
  if (combined.length || (target !== "original" && audio.length && !sound)) throw new MediaError("MEDIA_LIMIT");
  if (target === "original" && (sound || videoOnly.length)) throw new MediaError("NO_ORIGINAL");
  throw new MediaError("NO_DIRECT_TRACK");
}
function tiktokSource(page: URL, script: string): string | undefined {
  const detail = JSON.parse(script)?.__DEFAULT_SCOPE__?.["webapp.video-detail"];
  const item = detail?.itemInfo?.itemStruct;
  const id = page.pathname.match(/\/video\/(\d+)/)?.[1];
  if (
    detail?.statusCode !== 0 ||
    !id ||
    !item ||
    String(item.id) !== id ||
    item.privateItem ||
    item.secret ||
    item.author?.privateAccount ||
    item.item_control?.can_download === false ||
    item.itemControl?.canDownload === false ||
    item.video?.downloadDisabled ||
    item.downloadSetting === 3 ||
    item.music?.isCopyrighted
  )
    return;
  return typeof item.video?.downloadAddr === "string" ? item.video.downloadAddr : undefined;
}

// Bind redirects and structured metadata to the post the user selected.
// Profiles, timelines, related posts and playlists are never a fallback.
function postId(page: URL) {
  switch (platform(page)) {
    case "instagram": return page.pathname.match(/^\/(?:[a-zA-Z0-9._]+\/)?(?:p|reels?|tv)\/([\w-]+)\/?$/)?.[1];
    case "x": return page.pathname.match(/^\/(?:[\w]+|i\/web)\/status\/(\d{1,24})(?:\/video\/1)?\/?$/)?.[1];
    case "tiktok": return page.pathname.match(/\/video\/(\d+)\/?$/)?.[1];
    case "youtube": return youtubeId(page);
    default: return;
  }
}

function samePost(page: URL, other: string) {
  const url = publicLink(other, page);
  return platform(url) === platform(page) && !!postId(page) && postId(page) === postId(url);
}

// Only the primary, public VideoObject. Do not recurse into recommendations.
function structuredVideo(script: string, page: URL): string | undefined {
  const data = JSON.parse(script);
  const items = Array.isArray(data) ? data : Array.isArray(data?.["@graph"]) ? data["@graph"] : [data];
  const files = new Set<string>();
  for (const item of items) {
    const video = item?.["@type"] === "VideoObject" ? item : item?.video;
    if (video?.["@type"] !== "VideoObject" || typeof video.contentUrl !== "string") continue;
    if ([item, video].some((entry) => String(entry.isAccessibleForFree) === "false" || String(entry.requiresSubscription) === "true"))
      throw new MediaError("PAGE_RESTRICTED");
    if (typeof item.url === "string" && !samePost(page, item.url)) continue;
    if (items.length > 1 && typeof item.url !== "string") continue;
    if (typeof video.url === "string" && !samePost(page, video.url)) continue;
    files.add(video.contentUrl);
  }
  return files.size === 1 ? files.values().next().value : undefined;
}

export function mediaLocation(html: string, page: URL, format: MediaTarget = "original"): MediaInput {
  const type = platform(page);
  const social = type === "instagram" || type === "x";
  if (social && !postId(page)) throw new MediaError("PAGE_UNAVAILABLE");
  let candidate: MediaInput | undefined,
    script: string | undefined,
    inMedia = false,
    prohibited = false;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (
        name === "script" &&
        (type === "youtube" || (social && attrs.type?.toLowerCase() === "application/ld+json") || (type === "tiktok" && attrs.id === "__UNIVERSAL_DATA_FOR_REHYDRATION__"))
      )
        script = "";
      if (social && name === "meta" && attrs.content) {
        const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
        if (key === "og:url" && !samePost(page, attrs.content)) prohibited = true;
        if (/^(?:og:video(?::(?:secure_)?url)?|twitter:player:stream)$/.test(key)) {
          const direct = publicLink(attrs.content, page);
          if (mediaHost(type, direct.hostname) && (type !== "instagram" || !under(direct.hostname, "instagram.com") || /\.mp4$/i.test(direct.pathname)))
            candidate ??= direct.href;
        }
      }
      if (name === "video" || name === "audio") {
        inMedia = true;
        if (/\bnodownload\b/i.test(attrs.controlslist ?? "")) prohibited = true;
        if (type === "other" && attrs.src) candidate ??= attrs.src;
      }
      if (type === "other" && inMedia && name === "source" && attrs.src) candidate ??= attrs.src;
      if (
        name === "meta" &&
        type === "other" &&
        /^og:(?:video|audio)(?::(?:secure_)?url)?$/i.test(attrs.property ?? attrs.name ?? "") &&
        attrs.content
      )
        candidate ??= attrs.content;
    },
    ontext(text) {
      if (script !== undefined) script += text;
    },
    onclosetag(name) {
      if (name === "video" || name === "audio") inMedia = false;
      if (name === "script" && script !== undefined) {
        try {
          if (social) {
            const file = structuredVideo(script, page);
            candidate ??= file;
          } else candidate ??= type === "youtube" ? youtubeSource(page, script, format) : tiktokSource(page, script);
        } catch (err) {
          if (err instanceof MediaError) throw err;
          /* An incomplete or different data object is not a download. */
        }
        script = undefined;
      }
    },
  });
  parser.end(html);
  if (!prohibited && type === "youtube" && typeof candidate === "object" && candidate) return candidate;
  if (prohibited || typeof candidate !== "string" || !candidate.trim()) throw new MediaError("PAGE_UNAVAILABLE");
  const target = publicLink(candidate.trim(), page);
  if (!mediaHost(type, target.hostname) || target.href === page.href) throw new MediaError("PAGE_UNAVAILABLE");
  return target.href;
}

async function* bounded(
  body: ReadableStream<Uint8Array>,
  limit: number,
  expected: number | undefined,
  signal: AbortSignal,
) {
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new MediaError("MEDIA_LIMIT");
      yield value;
    }
    if (!total || (expected !== undefined && total !== expected)) throw new MediaError("INCOMPLETE");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// A page can name one complete file, or a matched video/audio pair. No
// credentials or referrer forwarded. Never send a URL to a decoder or a model.
export async function resolveMedia(
  raw: string,
  dir: string,
  signal: AbortSignal,
  request: typeof safeFetch = safeFetch,
  format: MediaTarget = "original",
): Promise<MediaInput> {
  const visited = new Set<string>();
  let url = publicLink(raw),
    fromPage: Source | undefined;
  const initial = url;
  let nextAudio: string | undefined;
  let firstVideo: string | undefined;
  let remaining = MAX_VIDEO_BYTES;
  for (let hop = 0; hop < 7; hop++) {
    signal.throwIfAborted();
    if (visited.has(url.href) || (fromPage && !mediaHost(fromPage, url.hostname)))
      throw new MediaError("SOURCE_BLOCKED");
    visited.add(url.href);
    const response = await request(url.href, {
      publicOnly: true,
      redirect: "manual",
      signal,
      credentials: "omit",
      headers: {
        "accept-encoding": "identity",
        accept: "video/*, audio/*, application/octet-stream, text/html;q=0.8",
      },
    }).catch((err) => {
      throw new MediaError(err instanceof DestinationRejected ? "SOURCE_BLOCKED" : "SOURCE_FAILED");
    });
    try {
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const next = publicLink(response.headers.get("location") ?? "", url);
        const site = platform(url);
        if (!fromPage && postId(initial) && !mediaHost(platform(initial), next.hostname) && !samePost(initial, next.href))
          throw new MediaError("SOURCE_BLOCKED");
        if (!fromPage && postId(initial) && platform(next) === platform(initial) && postId(next) !== postId(initial))
          throw new MediaError("SOURCE_BLOCKED");
        if (!fromPage && site !== "other" && platform(next) !== site && !mediaHost(site, next.hostname))
          throw new MediaError("SOURCE_BLOCKED");
        if (!fromPage && site !== "other" && platform(next) !== site) fromPage = site;
        url = next;
        continue;
      }
      if ([404, 410].includes(response.status)) throw new MediaError("SOURCE_MISSING");
      if (response.status === 429) throw new MediaError("SOURCE_BUSY");
      if ([401, 403, 451].includes(response.status)) throw new MediaError("SOURCE_DENIED");
      if (response.status === 206 || response.headers.has("content-range")) throw new MediaError("INCOMPLETE");
      if (response.status !== 200) throw new MediaError("SOURCE_FAILED");
      const mime = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const html = mime === "text/html" || mime === "application/xhtml+xml";
      if (html && fromPage) throw new MediaError("PAGE_UNAVAILABLE");
      if (/mpegurl|dash\+xml|scpls/i.test(mime)) throw new MediaError("INVALID_MEDIA");
      if (!html && mime && !/^(?:video|audio)\//.test(mime) && mime !== "application/octet-stream")
        throw new MediaError("INVALID_MEDIA");
      const limit = html ? pageLimit : remaining;
      const length = response.headers.get("content-length");
      const expected = length === null || response.headers.has("content-encoding") ? undefined : Number(length);
      if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0 || expected > limit))
        throw new MediaError("MEDIA_LIMIT");
      if (!response.body) throw new MediaError("INCOMPLETE");
      const bytes = bounded(response.body, limit, expected, signal);
      if (html) {
        const chunks: Uint8Array[] = [];
        for await (const part of bytes) chunks.push(part);
        fromPage = platform(url);
        const source = mediaLocation(Buffer.concat(chunks).toString("utf8"), url, format);
        if (typeof source === "string") url = publicLink(source);
        else {
          url = publicLink(source.video);
          nextAudio = source.audio;
        }
        continue;
      }
      const path = firstVideo ? join(dir, "audio") : join(dir, "input");
      await pipeline(bytes, createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
      if (nextAudio) {
        remaining -= (await stat(path)).size;
        if (remaining <= 0) throw new MediaError("MEDIA_LIMIT");
        firstVideo = path;
        url = publicLink(nextAudio);
        nextAudio = undefined;
        continue;
      }
      return firstVideo ? { video: firstVideo, audio: path } : path;
    } catch (err) {
      if (err instanceof MediaError) throw err;
      throw new MediaError("INCOMPLETE");
    } finally {
      await response.body?.cancel().catch(() => {});
    }
  }
  throw new MediaError("SOURCE_BLOCKED");
}

// Multi-user servers accept specific public post paths, never arbitrary
// web destinations or a user-selected CDN URL.
export function hostedMediaLink(raw: string): boolean {
  const page = publicLink(raw);
  const site = page.hostname.replace(/^(?:www|mobile|m)\./, "");
  const path = page.pathname;
  switch (site) {
    case "instagram.com": case "instagr.am": case "x.com": case "twitter.com":
      return !!postId(page);
    case "youtube.com": case "youtube-nocookie.com":
      return (path === "/watch" && page.searchParams.getAll("v").length === 1 && /^[\w-]{11}$/.test(page.searchParams.get("v")!))
        || /^\/(?:shorts|embed|live)\/[\w-]{11}\/?$/.test(path);
    case "youtu.be": return /^\/[\w-]{11}\/?$/.test(path);
    case "tiktok.com": return /^\/(?:@[\w.-]+\/video\/\d+|t\/[\w-]+)\/?$/.test(path);
    case "vm.tiktok.com": case "vt.tiktok.com": return /^\/[\w-]+\/?$/.test(path);
    default: return false;
  }
}
