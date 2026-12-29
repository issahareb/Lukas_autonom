// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libHiggsfieldModelsMessages as localizedCopy } from "../locales/de";
/*
 * The studio has only had three hard-type model names in the old REST format
 * (higgsfield-ai/soul/standard, bytedance/seedance/v1/pro/ image-to-video,
 * kling-video/v2.1/pro/image-to-Video). The models are called differently about MCP — there is a
 * catalog of short IDs. The old paths are simply unknown in it, so any generation via MCP failed
 * because of a model name that does not exist. This is the standard text-to-video model in the
 * catalogue — Lukas couldn’t choose it because it didn’t appear in his list. This file is the one
 * place where the catalogue IDs are: once for the prompt (so that Lukas even knows what to choose
 * from) and once for the translation of old names, so that stored applications and stock code do not
 * go empty.
 */

export type HiggsfieldMediaType = "image" | "video";

/** Models from the MCP catalogue, with the what set from the server description. */
export const HIGGSFIELD_MODELS: Record<
  HiggsfieldMediaType,
  Array<{ id: string; name: string; wofuer: string }>
> = {
  image: [
    { id: "soul_2", name: "Soul 2", wofuer: "Portraits, Fashion, UGC, Editorial, Charakter-Referenzen" },
    { id: "nano_banana_pro", name: "Nano Banana Pro", wofuer: localizedCopy.wofuerImageKImagesTextThemDiagrams },
    { id: "marketing_studio_image", name: "Marketing Studio Image", wofuer: "Werbung, Produktbilder, Commercial" },
    { id: "soul_cast", name: "Soul Cast", wofuer: "Charakter/Avatar rein aus Text" },
  ],
  video: [
    { id: "seedance_2_5", name: "Seedance 2.5", wofuer: localizedCopy.wofuerVideoStandardTextVideoReferenceConsistency },
    { id: "kling3_0", name: "Kling 3.0", wofuer: "mehrere Einstellungen, Ton, Motion Transfer" },
    { id: "minimax_h3", name: "MiniMax H3", wofuer: "2K, Keyframes, Bild-/Video-/Audio-Referenzen" },
    { id: "marketing_studio_video", name: "Marketing Studio Video", wofuer: localizedCopy.wofuerVideoAdvertisingProductVideos },
  ],
};

export const HIGGSFIELD_DEFAULT: Record<HiggsfieldMediaType, string> = {
  image: "soul_2",
  video: "seedance_2_5",
};

function known(mediaType: HiggsfieldMediaType, id: string): boolean {
  return HIGGSFIELD_MODELS[mediaType].some((m) => m.id === id);
}

/**
 * Put a model name on a gullible catalog ID. Known ID -> unchanged. Old REST path -> translated.
 * Everything else -> the standard for this type of media, because a fictional name is just a failure
 * with detour in the studio.
 */
export function resolveHiggsfieldModel(
  mediaType: HiggsfieldMediaType,
  model: string | null | undefined,
): string {
  const raw = (model ?? "").trim();
  if (!raw) return HIGGSFIELD_DEFAULT[mediaType];
  if (known(mediaType, raw)) return raw;

  const lower = raw.toLowerCase();
  if (lower.includes("seedance")) return "seedance_2_5";
  if (lower.includes("kling")) return "kling3_0";
  if (lower.includes("minimax") || lower.includes("hailuo")) return "minimax_h3";
  if (lower.includes("marketing")) {
    return mediaType === "video" ? "marketing_studio_video" : "marketing_studio_image";
  }
  if (lower.includes("nano") || lower.includes("banana")) return "nano_banana_pro";
  if (lower.includes("soul")) return mediaType === "video" ? "seedance_2_5" : "soul_2";

  return HIGGSFIELD_DEFAULT[mediaType];
}

/**
 * Image or video? The old names were in the path ("image-to-video"), the catalog IDs were not — so
 * both are taken into account.
 */
export function higgsfieldMediaType(model: string | null | undefined): HiggsfieldMediaType {
  const lower = (model ?? "").toLowerCase();
  if (known("video", lower)) return "video";
  if (known("image", lower)) return "image";
  return lower.includes("video") ? "video" : "image";
}

/** The model list as text for the prompt — one source, not a second list. */
export function modelHintForPrompt(): string {
  const line = (t: HiggsfieldMediaType) =>
    HIGGSFIELD_MODELS[t].map((m) => `  - ${m.id}: ${m.wofuer}`).join("\n");
  return `BILD-MODELLE:\n${line("image")}\n\nVIDEO-MODELLE:\n${line("video")}`;
}

// Preserve the existing module API for consumers.
export { modelHintForPrompt as modelHinweisFuerPrompt };
