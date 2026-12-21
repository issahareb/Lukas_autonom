// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAiVoiceSessionMessages as localizedCopy } from "../../locales/de";
/*
 * GPT Live for dashboard, public widget and phone. Real-time model names and their VAD/transcription
 * parameters do not belong in a live session.
 */
export const VOICE_RULE = localizedCopy.speakNaturalGermanCalmDirect;

export function voiceModel(): string {
  const model = process.env.LUKAS_LIVE_MODEL?.trim() || "gpt-live-1";
  if (!model.startsWith("gpt-live-")) {
    throw new Error(localizedCopy.voiceModelLukasLiveModelMustGpt);
  }
  return model;
}

export function liveVoice(): string {
  return process.env.LUKAS_LIVE_VOICE?.trim() || "cedar";
}

/** Independent SIP voice; dashboard and widget retain their previous voice. */
export function phoneLiveVoice(): string {
  return process.env.LUKAS_TELEFON_LIVE_VOICE?.trim() || liveVoice();
}

/** WebRTC and SIP negotiate the audio format themselves. */
export function voiceAudio() {
  return { output: { voice: liveVoice() } };
}

// Preserve the existing module API for consumers.
export { VOICE_RULE as SPRACH_REGEL };
export { voiceModel as sprachModell };
export { liveVoice as sprachStimme };
export { phoneLiveVoice as telefonSprachStimme };
export { voiceAudio as sprachAudio };
