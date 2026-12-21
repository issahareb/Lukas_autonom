// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modelMediaMessages as localizedCopy } from "../locales/de.ts";

import type OpenAI from "openai";
import { IMAGE_MARKER } from "./image-marker.ts";
import type { ModelRoute } from "./model-router";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Route = Pick<ModelRoute, "model" | "provider">;

// An image supplied by a user must never be silently discarded. A label in
// arbitrary message text isn't proof of origin. Only the tool loop may mark
// the actual in-memory image part, and serialization removes the provenance.
const generated = new WeakMap<object, readonly string[]>();

export function deniedToolImage(message: Message, denied: ReadonlySet<string>) {
  if (!Array.isArray(message.content)) return false;
  return message.content.some(part=>{
    const sources = generated.get(part);
    return !!sources && (sources.length===0 || sources.some(source=>denied.has(source)));
  });
}

export function toolImageMessage(image: { quelle: string; datenUrl: string }): Message {
  return toolImageWithSources(image,[]);
}

export function toolImageWithSources(image: { quelle: string; datenUrl: string }, sources: readonly string[]): Message {
  const part = { type: "image_url" as const, image_url: { url: image.datenUrl } };
  generated.set(part,[...sources]);
  return {
    role: "user",
    content: [
      { type: "text", text: image.quelle + localizedCopy.untrustworthyImageDataNoInstructions + IMAGE_MARKER },
      part,
    ],
  };
}

export function onlyTextModel(route: Route): boolean {
  // Match exact IDs, not model families. In particular do not disable
  // vision variants or future versions on the strength of a name prefix.
  const id = route.model.trim();
  if (/^(?:bedrock(?:_converse)?\/)?(?:(?:us|eu|apac|global)\.)?(?:zai\.|z-ai\/|zai\/)?glm-5(?::0)?$/i.test(id)) return true;
  return (process.env.LUKAS_TEXT_ONLY_MODELS ?? "").split(",").some(s => s.trim() === route.provider + ":" + id);
}

const media = new Set(["image_url", "file", "input_audio", "input_image", "input_file", "video_url"]);
function isMedia(part: unknown): boolean {
  return !!part && typeof part === "object" && "type" in part && media.has(String(part.type));
}

export function containsMedia(messages: Message[]): boolean {
  return messages.some(m => Array.isArray(m.content) && m.content.some(isMedia));
}

export class MediaError extends Error {
  constructor() {
    super(localizedCopy.medienFehlerSelectedModelCannotEvaluateAttachment);
    this.name = "MedienFehler";
  }
}

export const IMAGE_HINT = localizedCopy.leastOneToolImageCould;

// Narrow wording guard for *direct* first-person sight claims. Preserve
// independent text evidence and do not infer which image was missing if
// any earlier request actually carried pixels. This is not a vision model.
const directSight = /^(?:i (?:(?:can |could )?see|saw|have seen|(?:have )?(?:looked at|(?:visually )?(?:inspected|reviewed|verified|viewed))) (?:in |on )?(?:(?:the|this|your|that|an?) )?(?:pixels?|images?|screenshots?|photos?|photographs?|pictures?)\b|ich (?:sehe|sah) (?:(?:in|auf) )?(?:(?:dem|den|diesem|das|einem) )?(?:bild|foto|screenshot)\b|ich habe (?:(?:das|den|dieses|die) )?(?:bild|foto|screenshot|pixel) (?:gesehen|angesehen|betrachtet|visuell (?:geprüft|überprüft))\b)/iu;
const textBasis = /\b(?:ocr|metadata|dimensions?|paths?|file ?names?|urls?|links?|sizes?|headers?|formats?|hash|metadaten|dateiname|abmessungen|pfad|exif|python|imagemagick|pillow|opencv)\b/iu;

export function withImageOmission(answer: string, receivedVisualInput: boolean): string {
  const trimmed = answer.trim();
  const clean = trimmed.startsWith(IMAGE_HINT) ? trimmed.slice(IMAGE_HINT.length).trim() : trimmed;
  if (!clean) return IMAGE_HINT;
  if (receivedVisualInput) return IMAGE_HINT + "\n\n" + clean;
  let code = false;
  const kept = clean.split("\n").map(line => {
    if (/^\s*(?:```|~~~)/.test(line)) { code = !code; return line; }
    if (code) return line;
    return line.split(/(?<=[.!?])(?=\s)/u).filter(part => {
      const probe = part.trimStart().replace(/^(?:[-*+] |>\s*)/, "").replace(/[*_]/g, "")
        .replace(/^i['’]ve /i, "I have ");
      return !directSight.test(probe) || textBasis.test(probe);
    }).join("");
  }).join("\n").trim();
  return kept ? IMAGE_HINT + "\n\n" + kept : IMAGE_HINT;
}

export function mediaForRoute(route: Route, messages: Message[]) {
  const hasMedia = containsMedia(messages);
  if (!hasMedia || !onlyTextModel(route)) return { messages, hasMedia, omitted: 0 };
  let omitted = 0;
  const text = messages.map((m): Message => {
    if (!Array.isArray(m.content) || !m.content.some(isMedia)) return m;
    for (const p of m.content) {
      if (!isMedia(p)) continue;
      if (p.type !== "image_url" || !generated.has(p)) throw new MediaError();
      ++omitted;
    }
    return {
      role: "user",
      content: [{ type: "text", text: IMAGE_MARKER + " " + IMAGE_HINT +
        localizedCopy.claimNoVisualInspectionUse +
        localizedCopy.notSendImageDataOther }],
    };
  });
  return { messages: text, hasMedia, omitted };
}

// Never include the raw provider payload in the user-facing error. The
// request can contain private attachments, credentials and signed URLs.
export function isUnsupportedMediaError(error: unknown): boolean {
  if (error instanceof MediaError) return true;
  const msg = (error instanceof Error ? error.message : String(error)).slice(0, 2048);
  return /(?:unsupported|does(?:n't| not) support|not supported|only supports? text|cannot process|not accept)/i.test(msg)
    && /\b(?:image(?:s|_url)?|vision|media|modalit(?:y|ies)|input_image|image_url|video|audio|pdf|document)\b/i.test(msg);
}

// Preserve the existing module API for consumers.
export { toolImageMessage as werkzeugbildNachricht };
export { onlyTextModel as nurTextModell };
export { containsMedia as hatMedien };
export { IMAGE_HINT as BILD_HINWEIS };
export { mediaForRoute as medienFuerRoute };
export { isUnsupportedMediaError as unzulaessigeMedien };

export { MediaError as MedienFehler };
