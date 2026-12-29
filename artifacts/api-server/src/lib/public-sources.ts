// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { libPublicSourcesMessages as localizedCopy } from "../locales/de";
import { libPublicSourcesMessages as english } from "../locales/en";
import { logger } from "./logger";

/*
 * Knowledge for the visitor chat that stays current without anyone maintaining it:
 * 1. Lukas about itself, read from the README and changelog that ship with the running code.
 * 2. The operator's published facts, read from /llms.txt of every website the chat is embedded in,
 *    plus the public repositories of the GitHub profile named there.
 * Everything here is already public. Requests carry no credentials, so a private repository or a
 * protected page can never appear.
 */

export type SourceKind = "site" | "github";
export type SourceState = {
  url: string;
  kind: SourceKind;
  text: string;
  checkedAt: number | null;
  loadedAt: number | null;
  changedAt: number | null;
  error: string | null;
};
type Entry = SourceState & { etag?: string };
type Language = "de" | "en";
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const SITE_INTERVAL = 15 * 60_000;
const GITHUB_INTERVAL = 60 * 60_000;
/** An unreachable site keeps its last text for a day. After that, no answer beats a stale one. */
const KEEP_UNREACHABLE = 24 * 60 * 60_000;
const READ_LIMIT = 128 * 1024;
const SITE_LIMIT = 6_000;
const GITHUB_LIMIT = 2_000;
const SELF_LIMIT = 6_000;
const CHANGES_LIMIT = 1_800;
const MAX_SITES = 4;

const PROFILE = /https:\/\/github\.com\/([a-z\d](?:[a-z\d-]{0,38}))(?=[\s)\]"'<.,]|\/?$|\/[\s)\]])/gim;

/** Cut at a line end so that no fact is left half finished. */
function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), Math.floor(limit * 0.6))).trimEnd();
}

/** The space keeps the text on both sides from forming a new comment. An unclosed comment hides the rest. */
function withoutComments(text: string): string {
  let result = "";
  for (let at = 0; ;) {
    const open = text.indexOf("<!--", at);
    if (open < 0) return result + text.slice(at);
    result += text.slice(at, open) + " ";
    const close = text.indexOf("-->", open + 4);
    if (close < 0) return result;
    at = close + 3;
  }
}

function plain(markdown: string, keepLinks: boolean): string {
  return withoutComments(markdown)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, "")
    .replace(/\[([^\]\n]*)\]\(([^)\s]+)\)/g, (_match, label: string, target: string) =>
      !keepLinks || !/^https?:/.test(target) || label.replace(/\/$/, "") === target.replace(/\/$/, "")
        ? label
        : `${label} (${target})`)
    .replace(/\*\*/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function websiteUrl(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "").replace(/^www\./, "");
  // Local previews and bare addresses are never an operator's published website.
  if (!/^(?=.{4,253}$)(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}$/.test(host) || /\.(?:local|localhost|internal|test|example)$/.test(host)) return null;
  return `https://${host}/llms.txt`;
}

/** Websites that already show the chat. LUKAS_PUBLIC_SOURCES adds more or turns loading off. */
export function configuredSources(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = env.LUKAS_PUBLIC_SOURCES?.trim() ?? "";
  if (/^(?:off|false|0|no)$/i.test(extra)) return [];
  const listed = extra.split(",").map((item) => item.trim()).filter(Boolean).map((item) => {
    if (/^https:\/\/github\.com\/[a-z\d-]+\/?$/i.test(item)) return item.replace(/\/$/, "");
    return /^https:\/\/[^/]+\/.+\.(?:txt|md)$/i.test(item) ? item : websiteUrl(item);
  });
  const embedded = `${env.LUKAS_VERTRIEBS_CHAT_ORIGINS ?? ""},${env.LUKAS_WIDGET_HOSTS ?? ""}`.split(",").map(websiteUrl);
  return [...new Set([...listed, ...embedded].filter((url): url is string => !!url))].slice(0, MAX_SITES + 2);
}

async function limitedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < READ_LIMIT) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, READ_LIMIT).toString("utf8");
}

type Repository = {
  name?: unknown; description?: unknown; language?: unknown; homepage?: unknown;
  pushed_at?: unknown; fork?: unknown; archived?: unknown; private?: unknown;
};

function repositories(body: string): string {
  const list: unknown = JSON.parse(body);
  if (!Array.isArray(list)) throw new Error("unexpected answer");
  const word = (value: unknown, limit: number) =>
    typeof value === "string" ? plain(value, false).replace(/\s+/g, " ").slice(0, limit) : "";
  return (list as Repository[])
    .filter((repo) => repo.private === false && !repo.fork && !repo.archived && word(repo.name, 100))
    .map((repo) => {
      const details = [word(repo.language, 40), word(repo.homepage, 120), word(repo.pushed_at, 10)].filter(Boolean).join(", ");
      const description = word(repo.description, 220);
      return `- ${word(repo.name, 100)}${description ? `: ${description}` : ""}${details ? ` (${details})` : ""}`;
    })
    .join("\n");
}

function repositoryRoot(): string | null {
  let folder = process.cwd();
  for (let level = 0; level < 6; level++) {
    if (existsSync(path.join(folder, "CHANGELOG.md")) && existsSync(path.join(folder, "README.md"))) return folder;
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  return null;
}

function section(markdown: string, heading: RegExp): string {
  const start = heading.exec(markdown);
  if (!start) return "";
  const rest = markdown.slice(start.index + start[0].length);
  const end = /^## /m.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

/** What this running version can do. New features reach visitors with the deployment that adds them. */
export function selfDescription(language: Language, root = repositoryRoot()): string {
  if (!root) return "";
  try {
    const read = (file: string) => readFileSync(path.join(root, file), "utf8");
    const abilities = language === "de"
      ? section(read("README.de.md"), /^## Was er kann\s*$/m)
      : section(read("README.md"), /^## What it can do\s*$/m);
    const changelog = read("CHANGELOG.md");
    const latest = /^## (\d[^\n]*)$/m.exec(changelog);
    const changes = latest ? section(changelog, new RegExp(`^## ${latest[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m")) : "";
    const news = changes.replace(/^### (?:Upgrading|Update)\b[\s\S]*$/m, "");
    const copy = language === "en" ? english : localizedCopy;
    // Joining wrapped lines saves tokens and keeps each capability in one piece.
    const unwrap = (text: string) => plain(text, false)
      .replace(/\n(?!\n|- |#)\s*/g, " ")
      .replace(/^#+ /gm, "")
      .replace(/ (?:See|Siehe) [^.\n]{1,60}\./g, "");
    return copy.aboutLukas(
      latest?.[1].replace(/\s*·.*$/, "") ?? "",
      shorten(unwrap(abilities), SELF_LIMIT),
      shorten(unwrap(news), CHANGES_LIMIT),
    );
  } catch {
    return "";
  }
}

export function createPublicSources(options: {
  fetcher?: Fetcher;
  sources?: () => string[];
  now?: () => number;
} = {}) {
  const now = options.now ?? Date.now;
  const listed = options.sources ?? configuredSources;
  const fetcher: Fetcher = options.fetcher ?? (async (url, init) => {
    const { safeFetch } = await import("./network-guard");
    return safeFetch(url, { ...init, publicOnly: true, maxWeiterleitungen: 3 });
  });
  const entries = new Map<string, Entry>();
  let running: Promise<void> | null = null;

  function wanted(): Array<{ url: string; kind: SourceKind }> {
    const urls = listed();
    const sites = urls.filter((url) => !url.startsWith("https://github.com/")).slice(0, MAX_SITES);
    const profiles = new Set(urls.filter((url) => url.startsWith("https://github.com/")).map((url) => url.toLowerCase()));
    if (!profiles.size) {
      // Only an unambiguous profile counts. A page that also names partners stays without one.
      for (const url of sites) {
        for (const match of (entries.get(url)?.text ?? "").matchAll(PROFILE)) profiles.add(`https://github.com/${match[1].toLowerCase()}`);
      }
      if (profiles.size > 1) profiles.clear();
    }
    return [
      ...sites.map((url) => ({ url, kind: "site" as const })),
      ...[...profiles].slice(0, 1).map((url) => ({ url, kind: "github" as const })),
    ];
  }

  async function load(url: string, kind: SourceKind): Promise<void> {
    const before = entries.get(url);
    const entry: Entry = before ?? { url, kind, text: "", checkedAt: null, loadedAt: null, changedAt: null, error: null };
    entries.set(url, entry);
    const target = kind === "github"
      ? `https://api.github.com/users/${url.slice("https://github.com/".length)}/repos?per_page=100&sort=pushed&type=owner`
      : url;
    const drop = (error: string) => Object.assign(entry, { text: "", etag: undefined, loadedAt: null, error });
    try {
      const response = await fetcher(target, {
        headers: {
          Accept: kind === "github" ? "application/vnd.github+json" : "text/plain, text/markdown",
          "User-Agent": "lukas-public-sources",
          ...(entry.etag && entry.text ? { "If-None-Match": entry.etag } : {}),
        },
        signal: AbortSignal.timeout(10_000),
      });
      entry.checkedAt = now();
      if (response.status === 304) {
        await response.body?.cancel().catch(() => {});
        Object.assign(entry, { loadedAt: now(), error: null });
        return;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        // Withdrawn by the operator: stop using it at once.
        if ([401, 403, 404, 410].includes(response.status) && kind === "site") return void drop(`HTTP ${response.status}`);
        throw new Error(`HTTP ${response.status}`);
      }
      const type = response.headers.get("content-type") ?? "";
      if (kind === "site" && !/^text\/(?:plain|markdown)\b/i.test(type)) {
        // Many sites answer unknown addresses with their HTML start page.
        await response.body?.cancel().catch(() => {});
        return void drop("no llms.txt");
      }
      const body = await limitedText(response);
      const text = cleanKnowledge(kind === "github" ? shorten(repositories(body), GITHUB_LIMIT) : shorten(plain(body, true), SITE_LIMIT));
      if (text !== entry.text) entry.changedAt = now();
      Object.assign(entry, { text, etag: response.headers.get("etag") ?? undefined, loadedAt: now(), error: null });
    } catch (err) {
      entry.checkedAt = now();
      const reason = err instanceof Error && /^HTTP \d+$/.test(err.message) ? err.message : "not reachable";
      if (entry.loadedAt !== null && now() - entry.loadedAt > KEEP_UNREACHABLE) drop(reason);
      else entry.error = reason;
    }
  }

  async function run(force: boolean): Promise<void> {
    const due = (item: { url: string; kind: SourceKind }) => {
      const checked = entries.get(item.url)?.checkedAt;
      return force || checked == null || now() - checked >= (item.kind === "github" ? GITHUB_INTERVAL : SITE_INTERVAL) - 5_000;
    };
    await Promise.all(wanted().filter((item) => item.kind === "site" && due(item)).map((item) => load(item.url, item.kind)));
    // The profile is only known once the pages that name it have been read.
    const current = wanted();
    await Promise.all(current.filter((item) => item.kind === "github" && due(item)).map((item) => load(item.url, item.kind)));
    const keep = new Set(current.map((item) => item.url));
    for (const url of entries.keys()) if (!keep.has(url)) entries.delete(url);
  }

  function refresh(force = false): Promise<void> {
    running ??= run(force).finally(() => { running = null; });
    return running;
  }

  /** The first visitor after a start waits briefly. Later requests always use the snapshot. */
  async function ready(limitMs = 1_500): Promise<void> {
    if (!running || [...entries.values()].some((entry) => entry.loadedAt !== null)) return;
    await Promise.race([running, new Promise((resolve) => setTimeout(resolve, limitMs).unref())]);
  }

  function publicFacts(language: Language): string {
    const copy = language === "en" ? english : localizedCopy;
    const loaded = [...entries.values()].filter((entry) => entry.text);
    if (!loaded.length) return "";
    return copy.publishedFacts(loaded
      .map((entry) => `## ${entry.kind === "github" ? copy.repositories(entry.url) : entry.url.replace(/^https:\/\//, "").replace(/\/llms\.txt$/, "")}\n${entry.text}`)
      .join("\n\n"));
  }

  const overview = (): SourceState[] => [...entries.values()].map(({ etag: _etag, ...state }) => ({ ...state }));
  return { refresh, ready, publicFacts, overview };
}

const live = createPublicSources();
const own = new Map<Language, string>();

/** Both blocks for a visitor prompt. `facts` may support a stated price, `self` never does. */
export async function livePublicKnowledge(language: Language): Promise<{ self: string; facts: string }> {
  if (!own.has(language)) own.set(language, selfDescription(language));
  if (!privateKnowledgeAllowed()) return { self: own.get(language)!, facts: "" };
  await live.ready();
  return { self: own.get(language)!, facts: live.publicFacts(language) };
}

export const publicSourcesOverview = () => live.overview();
export const refreshPublicSources = () => live.refresh(true);

let timer: NodeJS.Timeout | null = null;
export function startPublicSources(): void {
  if (timer) return;
  const tick = () => void live.refresh().catch((err) => logger.warn({ err }, "Public sources not refreshed"));
  tick();
  timer = setInterval(tick, SITE_INTERVAL);
  timer.unref();
}
