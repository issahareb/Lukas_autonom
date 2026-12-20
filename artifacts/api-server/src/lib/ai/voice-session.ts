// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * GPT Live for dashboard, public widget and phone. Real-time model names and their VAD/transcription
 * parameters do not belong in a live session.
 */
const VOICE_RULE = `Sprich natürliches Deutsch, ruhig und direkt.
Antworte in kurzen Sätzen ohne Markdown. Höre auch während eigener Antworten zu,
lasse dich unterbrechen und berücksichtige Korrekturen sofort.`;

function voiceModel(): string {
  const model = process.env.LUKAS_LIVE_MODEL?.trim() || "gpt-live-1";
  if (!model.startsWith("gpt-live-")) {
    throw new Error("LUKAS_LIVE_MODEL muss ein GPT-Live-Modell sein.");
  }
  return model;
}

function voiceVoice(): string {
  return process.env.LUKAS_LIVE_VOICE?.trim() || "cedar";
}

/** Independent SIP voice; dashboard and widget retain their previous voice. */
function phoneVoiceVoice(): string {
  return process.env.LUKAS_TELEFON_LIVE_VOICE?.trim() || voiceVoice();
}

/** WebRTC and SIP negotiate the audio format themselves. */
function voiceAudio() {
  return { output: { voice: voiceVoice() } };
}

// Preserve the existing module API for consumers.
export { VOICE_RULE as SPRACH_REGEL };
export { voiceModel as sprachModell };
export { voiceVoice as sprachStimme };
export { phoneVoiceVoice as telefonSprachStimme };
export { voiceAudio as sprachAudio };
