// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The script of a motion video and the rules it has to pass before anything is animated. A model
 * writes the script, this file decides: every quoted fact must stand on the website, every number
 * on screen or in the voice must come from the website or from the order. Pure functions, no I/O.
 */
export type Page = { url: string; title: string; text: string };
export type Scene = {
  start: number; end: number;
  text: string[]; picture: string; transition: string; voice: string;
  facts: Array<{ page: number; quote: string }>;
};
export const MOODS = ["warm", "bright", "driving", "calm"] as const;
export const CUES = ["whoosh", "hit", "pop", "tick", "rise"] as const;
export type Sound = { mood: (typeof MOODS)[number]; tempo: number; cues: Array<{ at: number; kind: (typeof CUES)[number] }> };
export type Script = { title: string; language: string; idea: string; look: Record<string, string>; scenes: Scene[]; sound: Sound };

/** Installed in the browser image (services/browser/Dockerfile). Nothing can be loaded from the web. */
export const FONTS = ["Inter", "Manrope", "Sora", "League Spartan", "Bebas Neue", "EB Garamond", "JetBrains Mono"] as const;
export const EMOJI = /(?![#*\d©®™])\p{Extended_Pictographic}/u;

const text = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const number = (value: unknown, low: number, high: number, otherwise: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : otherwise;
};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const round = (n: number) => Math.round(n * 100) / 100;

/** The first complete JSON object of an answer, also from inside a code block. */
export function jsonIn(answer: string): Record<string, unknown> | null {
  const from = answer.indexOf("{"), to = answer.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  try {
    const value = JSON.parse(answer.slice(from, to + 1));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

/** Bring the answer into a fixed shape. The scenes follow one another without a gap. */
export function readScript(answer: string, seconds: number): Script | null {
  const raw = jsonIn(answer);
  if (!raw) return null;
  const look = (raw.look ?? {}) as Record<string, unknown>, sound = (raw.sound ?? {}) as Record<string, unknown>;
  const lengths = list(raw.scenes).map((entry) => {
    const s = (entry ?? {}) as Record<string, unknown>;
    return { s, length: number(Number(s.end) - Number(s.start), 1.2, 20, 0) };
  }).filter(({ length }) => length > 0).slice(0, 14);
  const total = lengths.reduce((sum, { length }) => sum + length, 0);
  if (!total) return null;
  // The ordered length holds. A script that runs a little long or short is stretched as a whole.
  const scale = seconds / total;
  let at = 0;
  const scenes = lengths.map(({ s, length }): Scene => {
    const start = round(at);
    at += length * scale;
    return {
      start, end: round(at),
      text: list(s.text).map((line) => text(line, 160)).filter(Boolean).slice(0, 6),
      picture: text(s.picture, 900), transition: text(s.transition, 300), voice: text(s.voice, 400),
      facts: list(s.facts).map((entry) => {
        const f = (entry ?? {}) as Record<string, unknown>;
        return { page: Math.round(number(f.page, 0, 99, 0)), quote: text(f.quote, 300) };
      }).filter((f) => f.quote).slice(0, 5),
    };
  });
  const mood = MOODS.find((m) => m === sound.mood) ?? "warm";
  return {
    title: text(raw.title, 90), language: text(raw.language, 12) || "de", idea: text(raw.idea, 400),
    look: Object.fromEntries(Object.entries(look).slice(0, 10).map(([key, value]) => [text(key, 30), text(value, 500)])),
    scenes,
    sound: {
      mood, tempo: Math.round(number(sound.tempo, 60, 150, 96)),
      cues: list(sound.cues).map((entry) => {
        const c = (entry ?? {}) as Record<string, unknown>;
        return { at: round(number(c.at, 0, seconds, 0) * scale), kind: CUES.find((k) => k === c.kind) ?? "tick" };
      }).filter((c) => c.at < seconds - 0.1).sort((a, b) => a.at - b.at).slice(0, 40),
    },
  };
}

const plain = (value: string) => value.toLowerCase().normalize("NFKC").replace(/[\u00ad\u200b-\u200d]/g, "")
  .replace(/[„“”"‚‘’'`´»«]/g, "").replace(/[–—‑]/g, "-").replace(/\s+/g, " ").trim();
const numbers = (value: string) => plain(value).match(/\d+(?:[.,:]\d+)*/g) ?? [];

/** What has to be corrected before the film. Empty: the script holds. */
export function scriptProblems(script: Script, pages: Page[], brief: string, voice: boolean): string[] {
  const problems: string[] = [];
  const sources = pages.map((p) => plain(`${p.title}\n${p.text}`));
  const known = new Set([...sources, plain(brief)].flatMap(numbers));
  if (script.scenes.length < 3) problems.push("Fewer than 3 scenes. Write 4 to 9 scenes.");
  if (!script.title) problems.push("The title is missing.");
  script.scenes.forEach((scene, i) => {
    const name = `Scene ${i + 1}`, length = scene.end - scene.start;
    const shown = [...scene.text, scene.voice].join(" ");
    for (const { page, quote } of scene.facts) {
      const found = sources[page - 1]?.includes(plain(quote)) ?? false;
      if (!found) problems.push(`${name}: the quote "${quote.slice(0, 120)}" is not on page ${page}. Quote word for word or remove the statement.`);
    }
    for (const n of new Set(numbers(shown))) {
      // A bare 1, 2, 3 that numbers the steps of a film is not a claim.
      if (known.has(n) || scene.text.some((line) => new RegExp(`^0?${n}[.)]?$`).test(line.trim()) && Number(n) <= 9)) continue;
      problems.push(`${name}: the number ${n} appears neither on the website nor in the order. Remove it.`);
    }
    if (!scene.picture) problems.push(`${name}: the description of the picture is missing.`);
    const words = scene.text.join(" ").split(/\s+/).filter(Boolean).length;
    if (words > Math.max(4, length * 3.4)) problems.push(`${name}: ${words} words on screen are too many for ${length.toFixed(1)} seconds.`);
    const spoken = scene.voice.split(/\s+/).filter(Boolean).length;
    if (voice && spoken > Math.max(4, length * 2.7)) problems.push(`${name}: ${spoken} spoken words are too many for ${length.toFixed(1)} seconds.`);
    if (EMOJI.test(shown + scene.picture)) problems.push(`${name}: no emojis.`);
  });
  return problems.slice(0, 20);
}

const FORBIDDEN: Array<[RegExp, string]> = [
  [/\b(?:src|href|xlink:href|action|data)\s*=\s*["']?\s*(?:https?:)?\/\//i, "an external address in an attribute"],
  [/url\(\s*["']?\s*(?:https?:)?\/\//i, "an external address in CSS"],
  [/@import\b/i, "@import"],
  [/<\s*(?:iframe|link|object|embed|video|audio|base|form)\b/i, "an element that loads or embeds something"],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon)\b/, "a network call"],
  [/\b(?:requestAnimationFrame|setTimeout|setInterval)\s*\(/, "a timer (everything must follow from window.film(t) or CSS animations)"],
  [/\b(?:Date\.now|new Date|performance\.now|Math\.random)\b/, "a clock or a random number (every moment must look the same each time)"],
];

/** The document out of the answer: a code block or everything from the doctype on. */
export function filmIn(answer: string): string | null {
  const block = /```(?:html)?\s*\n([\s\S]*?)\n```/i.exec(answer)?.[1] ?? answer;
  const from = block.search(/<!doctype html|<html[\s>]/i), to = block.toLowerCase().lastIndexOf("</html>");
  return from < 0 || to <= from ? null : block.slice(from, to + 7);
}

export function filmProblems(html: string, assets: string[]): string[] {
  const problems = FORBIDDEN.filter(([pattern]) => pattern.test(html)).map(([, name]) => `The document contains ${name}. Remove it.`);
  if (html.length > 400_000) problems.push("The document is longer than 400,000 characters.");
  if (!/@keyframes|window\.film\s*=|\.animate\(|<animate/.test(html)) problems.push("Nothing moves: there are neither keyframes nor window.film(t).");
  for (const [, name] of html.matchAll(/asset:([\w-]+)/g)) if (!assets.includes(name)) problems.push(`The picture asset:${name} does not exist. Available: ${assets.join(", ") || "none"}.`);
  if (EMOJI.test(html)) problems.push("The document contains an emoji.");
  return [...new Set(problems)];
}

/** Moments for the self-check: the middle of every scene, then the cuts between them. */
export function sampleTimes(scenes: Scene[]): { middle: number[]; all: number[] } {
  const middle = scenes.map((s) => round(s.start + (s.end - s.start) * 0.6));
  const cuts = scenes.slice(1).map((s) => round(s.start + 0.12));
  return { middle, all: [...new Set([...middle, ...cuts.slice(0, 16 - middle.length)])].sort((a, b) => a - b) };
}
