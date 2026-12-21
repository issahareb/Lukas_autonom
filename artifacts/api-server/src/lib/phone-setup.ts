// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPhoneSetupMessages as localizedCopy } from "../locales/de";
/*
 * Each installation brings its own provider, its own number, and its own keys — all as server
 * variables, nothing in the code. This tool tells Lukas what is already set and what is missing
 * (names only, never values), and provides the steps so that he can cleanly guide the operator
 * through the setup.
 */
type Stand = { name: string; gesetzt: boolean; wozu: string };

const set = (n: string) => !!process.env[n]?.trim();

function publicAddress(): string | null {
  const raw = process.env.LUKAS_PUBLIC_URL?.trim() || (process.env.RAILWAY_PUBLIC_DOMAIN?.trim() ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim()}` : "");
  try { return raw ? new URL(raw).origin : null; } catch { return null; }
}

export function phoneSetupStatus(): string {
  const provider = (process.env.LUKAS_TELEFON_ANBIETER ?? "").trim() || null;
  const telnyx: Stand[] = [
    { name: "LUKAS_TELEFON_ANBIETER", gesetzt: provider === "telnyx", wozu: localizedCopy.wozuPutTelnyx },
    { name: "TELNYX_API_KEY", gesetzt: set("TELNYX_API_KEY"), wozu: "Telnyx-Portal › API Keys" },
    { name: "TELNYX_NUMMER", gesetzt: set("TELNYX_NUMMER"), wozu: localizedCopy.wozuPurchasedTelephoneNumberFormat },
    { name: "TELNYX_APP_ID", gesetzt: set("TELNYX_APP_ID"), wozu: localizedCopy.wozuIdTeXmlApplication },
    { name: "TELNYX_PUBLIC_KEY", gesetzt: set("TELNYX_PUBLIC_KEY"), wozu: localizedCopy.wozuTelnyxPortalPublicKeySignature },
  ];
  const twilio: Stand[] = [
    { name: "TWILIO_ACCOUNT_SID", gesetzt: set("TWILIO_ACCOUNT_SID"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_AUTH_TOKEN", gesetzt: set("TWILIO_AUTH_TOKEN"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_NUMMER", gesetzt: set("TWILIO_NUMMER"), wozu: localizedCopy.wozuPurchasedTelephoneNumberFormat },
  ];
  const openai: Stand[] = [
    { name: "OPENAI_API_KEY", gesetzt: set("OPENAI_API_KEY") || set("AI_INTEGRATIONS_OPENAI_API_KEY"), wozu: "OpenAI-Plattform › API Keys (Live-Stimme)" },
    { name: "OPENAI_PROJECT_ID", gesetzt: set("OPENAI_PROJECT_ID"), wozu: localizedCopy.wozuProjProjectSettings },
    { name: "OPENAI_WEBHOOK_SECRET", gesetzt: set("OPENAI_WEBHOOK_SECRET"), wozu: localizedCopy.wozuSignatureKeyWebhookWhsec },
    { name: "LUKAS_PUBLIC_URL", gesetzt: set("LUKAS_PUBLIC_URL") || set("RAILWAY_PUBLIC_DOMAIN"), wozu: localizedCopy.wozuHttpsPublicAddressLukasInstallation },
  ];
  const address = publicAddress();
  const line = (s: Stand) => `- ${s.gesetzt ? "✅" : "⬜"} ${s.name} — ${s.wozu}`;
  const done = (l: Stand[]) => l.every((s) => s.gesetzt);

  return [
    localizedCopy.joinPhoneSetupTelefonDeviceStateInstallationNames,
    `Anbieter: ${provider ?? localizedCopy.joinPhoneSetupNotYetChosenStandardWould}`,
    "",
    localizedCopy.joinPhoneSetupTelnyxRecommendedGermanNumbersGpt,
    ...telnyx.map(line),
    "",
    "Twilio (Alternative):",
    ...twilio.map(line),
    "",
    localizedCopy.joinPhoneSetupOpenAiLiveVoiceAddress,
    ...openai.map(line),
    "",
    `Webhook-Adressen: ${address
      ? localizedCopy.joinPhoneSetupTelnyxTeXmlVoiceUrl(`${address}`, `${address}`, `${address}`)
      : localizedCopy.joinPhoneSetupFirstSetLukasPublicUrl}`,
    "",
    localizedCopy.joinPhoneSetupStepAlwaysOnlyOneThen,
    localizedCopy.chooseProvider,
    localizedCopy.purchaseNumber,
    localizedCopy.configureVoice,
    localizedCopy.configureWebhook,
    localizedCopy.setVariables,
    localizedCopy.testCall,
    "",
    done(openai) && (done(telnyx) || (provider !== "telnyx" && done(twilio)))
      ? localizedCopy.joinPhoneSetupResultAllMandatoryVariablesAre
      : localizedCopy.joinPhoneSetupResultVariablesAreStillMissing,
  ].join("\n");
}

// Preserve the existing module API for consumers.
export { phoneSetupStatus as telefonEinrichtungsStand };
