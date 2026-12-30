// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Motion video from a company address. Lukas reads the website, writes the script, builds the film as
 * an animated document, looks at his own pictures, corrects them, cuts and adds the sound.
 *
 * Script and film come from one model, Claude Opus 5.6 or GPT-6.3 Astra or a newer version of the two.
 * A person allows it with a click (frontier-consent.ts). There is no fallback: without that model
 * there is no film, and the finished video names the model that made it.
 *
 * The document was written after reading a foreign website. It therefore runs only in the browser
 * service, in a fresh browser without network, profiles or secrets (services/browser/film.mjs).
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type OpenAI from "openai";
import { db, attachments, type AttachmentOrigin } from "@workspace/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { motionVideoMessages as german } from "../locales/de";
import { motionVideoMessages as english } from "../locales/en";
import type { ModelRoute } from "../../../../lib/lukas-core/src/model/model-router";
import { modelName } from "../../../../lib/lukas-core/src/model/frontier";
import { reserveDirectAttempt } from "../../../../lib/lukas-core/src/usage/direct-spend";
import { SpendingDenied } from "../../../../lib/lukas-core/src/usage/spend-policy";
import { callLukasModel, isTruncated } from "./ai/model-client";
import { CHUNKED_VIDEO, MAX_UPLOAD_BYTES, reserveVideoSpace, sha256, storeVideo } from "./attachment-video";
import { browserServiceCall, browserServiceConfigured } from "./browser-service";
import { emergencyStopActive } from "./emergency-stop-state";
import { logger } from "./logger";
import { ReviewQueue, scratchAvailable } from "./media-capacity";
import { cutFilm, speechSamples } from "./motion-cut";
import { filmPrompt, reviewPrompt, scriptForFilm, scriptPrompt } from "./motion-prompts";
import { filmIn, filmProblems, readScript, sampleTimes, scriptProblems, type Page, type Script } from "./motion-script";
import { composeSound, type Speech } from "./motion-sound";
import { resolveFfmpeg } from "./video-frames";

const FORMATS = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080] } as const;
const FPS = 30;
const MORE_PAGES = 3;
/** Pages that describe the offer. Everything else on a company site rarely helps a film. */
const OFFER = /produkt|product|leistung|service|angebot|lösung|loesung|solution|feature|funktion|preis|pricing|über-?uns|ueber-?uns|about|kollektion|collection|shop|so-funktioniert|how-it-works|referenz|work/i;
const NOT_OFFER = /impressum|imprint|datenschutz|privacy|agb|terms|cookie|login|anmelden|karriere|career|jobs|warenkorb|cart|blog\/|news\/|support|hilfe|faq/i;

type Copy = typeof german;
const texts = (language?: "de" | "en"): Copy => language === "en" ? english as unknown as Copy : german;
/** A reason the operator can read as it is. */
class MotionStop extends Error {}
type Picture = { alt: string; hinter: string; breite: number; hoehe: number; daten: string };
export type Study = {
  ok: boolean; status?: number; url: string; titel: string; beschreibung: string; name: string; sprache: string; text: string; ueberschriften: string[];
  farben: { flaechen: string[]; knoepfe: string[]; texte: string[]; thema: string }; schriften: string[]; links: Array<{ url: string; text: string }>;
  ansicht?: string | null; logo?: Picture | null; bilder?: Picture[];
};
type Shots = { ok: boolean; bilder: string[]; befunde?: Array<{ zeit: number; art: string; text: string }>; fehler?: string[] };
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export type MotionRequest = { url: string; brief: string; format: keyof typeof FORMATS; seconds: number; language?: string; voice: boolean };
export type MotionContext = { route: ModelRoute; signal: AbortSignal; progress: (text: string) => void; language?: "de" | "en" };
export type MotionTools = {
  study: (url: string, pictures: boolean) => Promise<Study>;
  film: (input: Record<string, unknown>) => Promise<Shots>;
  model: (messages: Message[], maxTokens: number) => Promise<string>;
  /** null: no voice is set up. */
  speak: ((text: string, language: string) => Promise<Buffer>) | null;
};
export type MotionResult = { path: string; size: number; script: Script; seconds: number; pages: Page[]; credit: AttachmentOrigin; voice: boolean; corrected: number };

const studio = new ReviewQueue(10 * 60_000);

export function motionVideoRequest(input: Record<string, unknown>, copy: Copy = german): MotionRequest {
  let url: URL;
  try {
    const raw = String(input.url ?? "").trim();
    url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
  } catch { throw new MotionStop(copy.badAddress); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) throw new MotionStop(copy.badAddress);
  const seconds = Number(input.seconds);
  return {
    url: url.href, brief: typeof input.brief === "string" ? input.brief.trim().slice(0, 2000) : "",
    format: Object.hasOwn(FORMATS, String(input.format)) ? input.format as MotionRequest["format"] : "9:16",
    seconds: Number.isFinite(seconds) && seconds > 0 ? Math.min(60, Math.max(10, Math.round(seconds))) : 30,
    ...(typeof input.language === "string" && /^[a-z]{2}$/i.test(input.language) ? { language: input.language.toLowerCase() } : {}),
    voice: input.voice !== false,
  };
}

/** Browser service of this version, encoder and room on disk. Known before a model costs anything. */
export async function motionVideoReady(copy: Copy = german): Promise<string | null> {
  if (!browserServiceConfigured()) return copy.noBrowser;
  const health = await browserServiceCall<{ film?: unknown }>("healthz").catch(() => null);
  if (health?.film !== 1) return copy.oldBrowser;
  if (!resolveFfmpeg()) return copy.noEncoder;
  return await scratchAvailable(700 * 1024 * 1024) ? null : copy.noSpace;
}

/** The offer, not the imprint: start page first, then the pages that describe it best. */
export async function readCompany(url: string, study: MotionTools["study"], signal: AbortSignal, copy: Copy = german): Promise<{ start: Study; pages: Page[] }> {
  const start = await study(url, true);
  signal.throwIfAborted();
  if (!start.ok || !start.text?.trim()) throw new MotionStop(copy.unreadable(url, start.status ? `HTTP ${start.status}` : ""));
  const pages: Page[] = [{ url: start.url, title: start.titel, text: [start.beschreibung, start.text].filter(Boolean).join("\n") }];
  const here = new URL(start.url), seen = new Set([here.origin + here.pathname.replace(/\/$/, "")]);
  const further = start.links
    .map((link, i) => ({ ...link, rank: (OFFER.test(link.url) ? 2 : 0) + (OFFER.test(link.text) ? 2 : 0) - i / 100, no: NOT_OFFER.test(link.url) || NOT_OFFER.test(link.text) }))
    .filter((link) => !link.no && link.rank > 1).sort((a, b) => b.rank - a.rank);
  for (const link of further) {
    if (pages.length > MORE_PAGES) break;
    const key = link.url.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    // A page that does not answer is no reason to give up the film.
    const page = await study(link.url, false).catch(() => null);
    signal.throwIfAborted();
    if (page?.ok && page.text?.trim()) pages.push({ url: link.url, title: page.titel, text: page.text.slice(0, 7000) });
  }
  return { start, pages };
}

const picture = (data: string) => ({ type: "image_url" as const, image_url: { url: data } });

async function writeScript(o: MotionRequest, start: Study, pages: Page[], voice: boolean, tools: MotionTools, copy: Copy): Promise<Script> {
  const [width, height] = FORMATS[o.format];
  const material = [
    `Order: ${o.brief || "A film about the main offer."}`,
    ...pages.map((page, i) => `<page number="${i + 1}" address="${page.url}" title=${JSON.stringify(page.title)}>\n${page.text}\n</page>`),
    `Look of the website: ${JSON.stringify({ colours: start.farben, fonts: start.schriften, headings: start.ueberschriften.slice(0, 20) })}`,
    `Pictures for the film: ${JSON.stringify([...(start.logo ? [{ name: "logo", behind: start.logo.hinter, width: start.logo.breite, height: start.logo.hoehe }] : []),
      ...(start.bilder ?? []).map((b, i) => ({ name: `picture${i + 1}`, shows: b.alt, width: b.breite, height: b.hoehe }))])}. The attached pictures follow in this order after the view of the website.`,
  ].join("\n\n");
  const messages: Message[] = [
    { role: "system", content: scriptPrompt({ seconds: o.seconds, width, height, voice, language: o.language }) },
    { role: "user", content: [{ type: "text", text: material }, ...[start.ansicht, start.logo?.daten, ...(start.bilder ?? []).map((b) => b.daten)].filter((d): d is string => !!d).map(picture)] },
  ];
  let problems: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = await tools.model(messages, 16_000);
    const script = readScript(answer, o.seconds);
    problems = script ? scriptProblems(script, pages, o.brief, voice) : ["The answer is not the JSON object that was asked for."];
    if (script && !problems.length) return script;
    messages.push({ role: "assistant", content: answer }, { role: "user", content: `Correct this and answer with the complete JSON object:\n- ${problems.join("\n- ")}` });
  }
  logger.warn({ problems }, "Motion video: script did not pass");
  throw new MotionStop(copy.scriptFailed);
}

/** Film document, own pictures, correction. A document that fails technically never reaches the cut. */
async function buildFilm(o: MotionRequest, script: Script, start: Study, tools: MotionTools, copy: Copy, progress: (text: string) => void): Promise<{ html: string; corrected: number }> {
  const [width, height] = FORMATS[o.format], seconds = script.scenes.at(-1)!.end;
  const assets = new Map<string, Picture>();
  if (start.logo) assets.set("logo", start.logo);
  (start.bilder ?? []).forEach((b, i) => assets.set(`picture${i + 1}`, b));
  const names = [...assets.keys()];
  const complete = (html: string) => html.replace(/asset:([\w-]+)/g, (all, name) => assets.get(name)?.daten ?? all);
  const system: Message = { role: "system", content: filmPrompt({ seconds, width, height, assets: names }) };
  const facts = { company: start.name || start.titel, host: new URL(start.url).hostname.replace(/^www\./, "") };
  const order: Message = { role: "user", content: [
    { type: "text", text: `The script:\n${scriptForFilm(script, facts)}\n\nPictures: ${JSON.stringify([...assets].map(([name, p]) => ({ name, shows: p.alt, width: p.breite, height: p.hoehe, behind: p.hinter })))}. They are attached in this order.` },
    ...[...assets.values()].map((p) => picture(p.daten)),
  ] };
  let html = filmIn(await tools.model([system, order], 48_000)) ?? "", corrected = 0;
  const { middle, all } = sampleTimes(script.scenes);
  for (let round = 0; ; round++) {
    const rules = html ? filmProblems(html, names) : ["There was no complete HTML document in the answer."];
    const shots = rules.length ? null : await tools.film({ art: "pruefen", html: complete(html), breite: width, hoehe: height, zeiten: all });
    const seen = (shots?.befunde ?? []).filter((b) => middle.includes(b.zeit));
    const broken = [...rules, ...(shots && !shots.ok ? ["The camera could not record the document."] : []), ...(shots?.fehler ?? []).map((e) => `Script error: ${e}`),
      ...seen.filter((b) => b.art === "leer").map((b) => `At ${b.zeit} s the picture is empty.`)];
    const measured = seen.filter((b) => b.art !== "leer").map((b) => `At ${b.zeit} s: ${{ abgeschnitten: "cut off by the edge", verdeckt: "covered by its own frame", "zu klein": "too small" }[b.art] ?? b.art}: "${b.text}"`);
    // One look for taste, a second for text that is still cut off, more only while something is broken.
    if (round && !broken.length && (round > 1 || !measured.length) || round > 2) {
      if (!broken.length) return { html: complete(html), corrected };
      logger.warn({ broken }, "Motion video: film did not pass");
      throw new MotionStop(copy.filmFailed);
    }
    progress(copy.checking);
    const answer = await tools.model([system, order, { role: "assistant", content: html || "(no document)" }, { role: "user", content: [
      { type: "text", text: `${reviewPrompt}\n\nMust be fixed: ${broken.length ? "\n- " + broken.join("\n- ") : "nothing"}\nMeasured: ${measured.length ? "\n- " + measured.join("\n- ") : "nothing conspicuous"}\nPictures at ${all.join(", ")} seconds:` },
      ...(shots?.ok ? shots.bilder.map((b) => picture("data:image/jpeg;base64," + b)) : []),
    ] }], 48_000);
    const better = filmIn(answer);
    if (better) { html = better; corrected++; progress(copy.correcting); }
    else if (!broken.length) return { html: complete(html), corrected };
  }
}

/** Everything from the address to the finished file in `dir`. */
export async function createMotionVideo(o: MotionRequest, ctx: MotionContext, tools: MotionTools, dir: string): Promise<MotionResult> {
  const copy = texts(ctx.language);
  const [width, height] = FORMATS[o.format], { signal, progress } = ctx;
  const go = () => { signal.throwIfAborted(); if (emergencyStopActive()) throw new MotionStop(copy.emergencyStop); };
  progress(copy.reading);
  const { start, pages } = await readCompany(o.url, tools.study, signal, copy);
  const name = modelName(ctx.route.model), speak = o.voice ? tools.speak : null;
  go(); progress(copy.writing(pages.length, name));
  const script = await writeScript(o, start, pages, !!speak, tools, copy);
  go(); progress(copy.building(script.scenes.length, name));
  const { html, corrected } = await buildFilm(o, script, start, tools, copy, progress);
  go(); progress(copy.sounding);
  const voices: Speech[] = [];
  if (speak) for (const [i, scene] of script.scenes.entries()) if (scene.voice) {
    const at = scene.start + 0.15, samples = await speechSamples(dir, i, await speak(scene.voice, script.language), scene.end - at + 0.1, signal);
    go();
    voices.push({ at, samples });
  }
  const seconds = script.scenes.at(-1)!.end;
  const sound = await composeSound(script.sound, seconds, voices, signal);
  const credit: AttachmentOrigin = { by: "lukas", kind: "motion-video", script: name, film: name, cut: "L.U.K.A.S.", source: new URL(start.url).hostname.replace(/^www\./, ""), seconds, format: o.format, cuts: script.scenes.slice(1).map(scene => scene.start) };
  go(); progress(copy.recording(0));
  const { path, size } = await cutFilm({
    dir, width, height, fps: FPS, frames: Math.round(seconds * FPS), sound, signal, title: script.title,
    // Machine-readable mark for AI-generated video, next to the visible one in the chat.
    credit: `AI-generated. Script, animation and cut: L.U.K.A.S. Model: ${name}.`,
    progress: (done) => progress(copy.recording(Math.round(done * 100))),
    shoot: async (from, to) => {
      for (let attempt = 0; ; attempt++) {
        go();
        const shots = await tools.film({ art: "bilder", html, breite: width, hoehe: height, fps: FPS, von: from, bis: to }).catch(() => null);
        if (shots?.ok && shots.bilder.length === to - from) return shots.bilder.map((b) => Buffer.from(b, "base64"));
        if (attempt === 2) throw new MotionStop(copy.recordingFailed);
      }
    },
  });
  return { path, size, script, seconds, pages, credit, voice: voices.length > 0, corrected };
}

function realTools(ctx: MotionContext): MotionTools {
  const copy = texts(ctx.language);
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  return {
    study: (url, bilder) => browserServiceCall<Study>("study", { url, bilder }),
    film: (input) => browserServiceCall<Shots>("film", input),
    model: async (messages, maxTokens) => {
      const result = await callLukasModel({
        quelle: "chat", route: ctx.route, messages, maxTokens, signal: ctx.signal,
        // The named model or none. High effort also gives the request the time a long document needs.
        allowFallback: false, fixedEffort: "high", onDelta: () => {},
      });
      if (result.finishReason === "refusal" || !result.content.trim()) throw new MotionStop(copy.refused(modelName(ctx.route.model)));
      if (isTruncated(result)) throw new MotionStop(copy.truncated);
      return result.content;
    },
    speak: !apiKey ? null : async (text, language) => {
      const voice = process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb", model = process.env.ELEVENLABS_MODEL_ID ?? "eleven_flash_v2_5";
      await reserveDirectAttempt("elevenlabs-tts", model, text.length, "speech");
      const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
        method: "POST", redirect: "error", headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: model, ...(/^[a-z]{2}$/.test(language) && /flash_v2_5|turbo_v2_5|v3/.test(model) ? { language_code: language } : {}) }),
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)]),
      });
      if (!response.ok) throw new MotionStop(copy.voiceFailed(response.status));
      const audio = Buffer.from(await response.arrayBuffer());
      if (!audio.length || audio.length > 5 * 1024 * 1024) throw new MotionStop(copy.voiceFailed(response.status));
      return audio;
    },
  };
}

async function storeFilm(conversationId: number, film: MotionResult, copy: Copy): Promise<{ id: number; filename: string }> {
  const large = film.size > MAX_UPLOAD_BYTES, bytes = await readFile(film.path);
  const filename = `${film.credit.source.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "film"}-motion.mp4`;
  return db.transaction(async (tx) => {
    if (!await reserveVideoSpace(tx, film.size)) throw new MotionStop(copy.storageFull);
    const [row] = await tx.insert(attachments).values({
      conversationId, filename, mimeType: "video/mp4", sizeBytes: film.size, videoSha256: sha256(bytes), origin: film.credit,
      data: large ? CHUNKED_VIDEO : bytes.toString("base64"),
    }).returning({ id: attachments.id });
    if (large) await storeVideo(tx, row.id, film.path, film.size);
    return { id: row.id, filename };
  }, { isolationLevel: "read committed" });
}

/** A finished film belongs to the next answer of Lukas in this chat, not to the operator's draft. */
export async function attachFilms(tx: Pick<typeof db, "update">, conversationId: number, messageId: number): Promise<void> {
  await tx.update(attachments).set({ messageId })
    .where(and(eq(attachments.conversationId, conversationId), isNull(attachments.messageId), isNotNull(attachments.origin)));
}

/** Tool entry. `route` null: nobody allowed a model, so there is material for a script but no film. */
export async function motionVideoTool(input: Record<string, unknown>, o: { conversationId: number; allow: () => Promise<ModelRoute | null | undefined>; signal: AbortSignal; progress: (text: string) => void; language?: "de" | "en" }): Promise<string> {
  const copy = texts(o.language);
  const failed = (reason: string) => JSON.stringify({ ok: false, status: "failed", reason });
  let release: (() => void) | null = null, dir: string | undefined;
  try {
    const request = motionVideoRequest(input, copy);
    const missing = await motionVideoReady(copy);
    if (missing) return failed(missing);
    const route = await o.allow();
    o.signal.throwIfAborted();
    if (route === undefined) return failed(copy.noModel);
    if (route === null) {
      o.progress(copy.reading);
      const { pages } = await readCompany(request.url, (url) => browserServiceCall<Study>("study", { url, bilder: false }), o.signal, copy);
      return JSON.stringify({ ok: true, status: "script_only", reason: copy.notAllowed, instruction: copy.scriptOnly(request.seconds), material: pages.map((p) => ({ url: p.url, title: p.title, text: p.text.slice(0, 5000) })) });
    }
    release = await studio.acquire(o.signal);
    if (!release) return failed(copy.busy);
    dir = await mkdtemp(join(tmpdir(), "lukas-motion-"));
    const ctx: MotionContext = { route, signal: o.signal, progress: o.progress, language: o.language };
    const film = await createMotionVideo(request, ctx, realTools(ctx), dir);
    o.progress(copy.saving);
    const stored = await storeFilm(o.conversationId, film, copy);
    return JSON.stringify({
      ok: true, status: "done", video: { id: stored.id, filename: stored.filename, seconds: film.seconds, format: request.format, megabytes: Math.round(film.size / 104_857.6) / 10 },
      credit: copy.credit(film.credit.film), title: film.script.title, idea: film.script.idea,
      scenes: film.script.scenes.map((s) => ({ from: s.start, to: s.end, text: s.text, ...(s.voice ? { voice: s.voice } : {}), quotes: s.facts.map((f) => f.quote) })),
      pages: film.pages.map((p) => p.url), corrections: film.corrected,
      ...(request.voice && !film.voice ? { note: copy.noVoice } : {}), instruction: copy.done,
    });
  } catch (error) {
    if (o.signal.aborted) throw error;
    // A refused budget already says what is missing.
    if (error instanceof MotionStop || error instanceof SpendingDenied) return failed(error.message);
    logger.error({ err: error }, "Motion video failed");
    return failed(copy.failed);
  } finally {
    release?.();
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => logger.warn("Motion video cleanup failed"));
  }
}
