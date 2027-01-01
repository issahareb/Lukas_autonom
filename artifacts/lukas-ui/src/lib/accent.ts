// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * One chosen colour becomes everything that is Lukas: his eyes, his light, the tinted surfaces and the
 * links. Any colour may be chosen. Its hue stays, its lightness moves where it has to: his eyes shine
 * on black glass, and links stay readable on light and dark. The app does the same sums
 * (apps/ios/LukasKit Accent.swift); accent-cases.json holds both to the same results.
 */
export const LIME = "#c8f04a";
export const ICE = "#a9c4ff";

export type Accent = {
  glow: string; soft: string; text: string; stage: string; stageBright: string; stageDeep: string;
  darkSoft: string; darkText: string; darkStage: string; darkStageBright: string; darkStageDeep: string;
};

/** Preserve the original hand-drawn blue palette when selected. */
const ice: Accent = {
  glow: ICE, soft: "#eaf0ff", text: "#3a5bc7", stage: "#d6e2ff", stageBright: "#f4f7ff", stageDeep: "#b9ceff",
  darkSoft: "#232a3b", darkText: "#b4cbff", darkStage: "#222a3e", darkStageBright: "#3a4766", darkStageDeep: "#171c2a",
};

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const parts = (hex: string) => [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255));

/** Lightness, chroma and hue as the eye sees them (OKLCH). */
function seen(hex: string): [number, number, number] {
  const [r, g, b] = parts(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(x, y), Math.atan2(y, x)];
}

function light(lightness: number, chroma: number, hue: number): number[] {
  const x = chroma * Math.cos(hue), y = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const m = (lightness - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const s = (lightness - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** The nearest colour a screen can show: the same hue and lightness, less strong if need be. */
function shown(lightness: number, chroma: number, hue: number): string {
  const fits = (c: number) => light(lightness, c, hue).every((v) => v >= -0.0001 && v <= 1.0001);
  let strong = chroma;
  if (!fits(strong)) {
    let low = 0, high = chroma;
    for (let i = 0; i < 16; i++) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle; }
    strong = low;
  }
  return "#" + light(lightness, strong, hue).map((v) => Math.round(255 * encoded(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, "0")).join("");
}

/** The contrast of WCAG, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((hex) => { const [r, g, blue] = parts(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * blue + 0.05; });
  return Math.max(x, y) / Math.min(x, y);
}

export const isColour = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

export function accentOf(value: unknown): Accent {
  const hex = isColour(value) ? value.toLowerCase() : LIME;
  if (hex === ICE) return ice;
  const [lightness, chroma, hue] = seen(hex);
  const eyes = Math.min(0.95, Math.max(0.76, lightness));
  const tint = (l: number, share: number, most: number) => shown(l, Math.min(chroma * share, most), hue);
  const soft = tint(0.955, 0.25, 0.03), darkSoft = tint(0.285, 0.35, 0.035);
  let written = Math.min(lightness, 0.56), text = tint(written, 1.9, 0.17);
  while (contrast(text, soft) < 4.8) text = tint(written -= 0.01, 1.9, 0.17);
  let read = Math.max(eyes, 0.8), darkText = tint(read, 1, 0.12);
  while (contrast(darkText, darkSoft) < 7) darkText = tint(read += 0.01, 1, 0.12);
  return {
    glow: shown(eyes, chroma, hue), soft, text, stage: tint(0.905, 0.5, 0.055), stageBright: tint(0.975, 0.15, 0.015), stageDeep: tint(0.85, 0.8, 0.08),
    darkSoft, darkText, darkStage: tint(0.285, 0.4, 0.04), darkStageBright: tint(0.4, 0.55, 0.055), darkStageDeep: tint(0.23, 0.28, 0.028),
  };
}

const PLACE = "lukas_farbe";
export const savedAccent = () => { const own = localStorage.getItem(PLACE); return isColour(own) ? own.toLowerCase() : LIME; };

/** Colours the page. The browser remembers it, so the next visit starts in the right colour. */
export function applyAccent(value: unknown): void {
  const hex = isColour(value) ? value.toLowerCase() : LIME;
  let sheet = document.getElementById("lukas-accent");
  if (hex === LIME) { localStorage.removeItem(PLACE); sheet?.remove(); return; }
  localStorage.setItem(PLACE, hex);
  if (!sheet) { sheet = document.createElement("style"); sheet.id = "lukas-accent"; document.head.append(sheet); }
  const a = accentOf(hex);
  // Later than the style sheet of the page and more specific than its :root and .dark.
  sheet.textContent = `html:root{--hd-glow:${a.glow};--hd-glow-soft:${a.soft};--hd-glow-text:${a.text};--hd-stage:${a.stage};--hd-stage-light:${a.stageBright};--hd-stage-shadow:color-mix(in srgb,${a.text} 30%,transparent)}`
    + `html.dark:root{--hd-glow-soft:color-mix(in srgb,${a.glow} 11%,transparent);--hd-glow-text:${a.darkText};--hd-stage:${a.darkStageDeep};--hd-stage-light:${a.darkStageBright};--hd-stage-line:color-mix(in srgb,${a.glow} 14%,transparent);--hd-stage-shadow:#0009}`;
}
