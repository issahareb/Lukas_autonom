// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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

function phoneSetupStand(): string {
  const provider = (process.env.LUKAS_TELEFON_ANBIETER ?? "").trim() || null;
  const telnyx: Stand[] = [
    { name: "LUKAS_TELEFON_ANBIETER", gesetzt: provider === "telnyx", wozu: "auf telnyx setzen" },
    { name: "TELNYX_API_KEY", gesetzt: set("TELNYX_API_KEY"), wozu: "Telnyx-Portal › API Keys" },
    { name: "TELNYX_NUMMER", gesetzt: set("TELNYX_NUMMER"), wozu: "gekaufte Rufnummer im Format +49…" },
    { name: "TELNYX_APP_ID", gesetzt: set("TELNYX_APP_ID"), wozu: "ID der TeXML-Anwendung" },
    { name: "TELNYX_PUBLIC_KEY", gesetzt: set("TELNYX_PUBLIC_KEY"), wozu: "Telnyx-Portal › Public Key (Signaturprüfung)" },
  ];
  const twilio: Stand[] = [
    { name: "TWILIO_ACCOUNT_SID", gesetzt: set("TWILIO_ACCOUNT_SID"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_AUTH_TOKEN", gesetzt: set("TWILIO_AUTH_TOKEN"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_NUMMER", gesetzt: set("TWILIO_NUMMER"), wozu: "gekaufte Rufnummer im Format +49…" },
  ];
  const openai: Stand[] = [
    { name: "OPENAI_API_KEY", gesetzt: set("OPENAI_API_KEY") || set("AI_INTEGRATIONS_OPENAI_API_KEY"), wozu: "OpenAI-Plattform › API Keys (Live-Stimme)" },
    { name: "OPENAI_PROJECT_ID", gesetzt: set("OPENAI_PROJECT_ID"), wozu: "proj_… aus den Projekteinstellungen" },
    { name: "OPENAI_WEBHOOK_SECRET", gesetzt: set("OPENAI_WEBHOOK_SECRET"), wozu: "Signaturschlüssel des Webhooks (whsec_…)" },
    { name: "LUKAS_PUBLIC_URL", gesetzt: set("LUKAS_PUBLIC_URL") || set("RAILWAY_PUBLIC_DOMAIN"), wozu: "öffentliche https-Adresse dieser Lukas-Installation" },
  ];
  const address = publicAddress();
  const line = (s: Stand) => `- ${s.gesetzt ? "✅" : "⬜"} ${s.name} — ${s.wozu}`;
  const done = (l: Stand[]) => l.every((s) => s.gesetzt);

  return [
    "TELEFON-EINRICHTUNG — Stand dieser Installation (nur Namen, keine Werte):",
    `Anbieter: ${provider ?? "noch nicht gewählt (Standard wäre twilio)"}`,
    "",
    "Telnyx (empfohlen für deutsche Nummern, GPT-Live über SIP):",
    ...telnyx.map(line),
    "",
    "Twilio (Alternative):",
    ...twilio.map(line),
    "",
    "OpenAI Live-Stimme und Adresse:",
    ...openai.map(line),
    "",
    `Webhook-Adressen: ${address
      ? `Telnyx TeXML Voice URL: ${address}/api/telefon/telnyx/texml (POST) · Status-Callback: ${address}/api/telefon/telnyx/status · OpenAI-Webhook: ${address}/api/telefon/eingehend mit Ereignis live.transport.incoming`
      : "erst LUKAS_PUBLIC_URL setzen, dann nenne ich die genauen Adressen"}`,
    "",
    "SCHRITTE (immer nur einen, dann auf Bestätigung warten):",
    "1. Anbieter wählen. Telnyx: Konto anlegen, Zahlungsmittel hinterlegen.",
    "2. Rufnummer kaufen. Deutsche Ortsnummern verlangen einen Adressnachweis (Requirement Group) — vorher einreichen, sonst bleibt die Nummer gesperrt.",
    "3. TeXML-Anwendung anlegen, Voice URL wie oben (POST), Nummer der Anwendung zuweisen; für ausgehende Anrufe ein Outbound Voice Profile zuordnen.",
    "4. OpenAI-Projekt: API-Key, Projekt-ID, Webhook auf die Adresse oben mit Ereignis live.transport.incoming, Signaturschlüssel notieren.",
    "5. Variablen auf dem Server setzen (Railway: Service › Variables; Docker: .env). Werte NIE in den Chat schreiben lassen — wenn der Betreiber einen Schlüssel schickt, sofort darauf hinweisen, ihn zu erneuern.",
    "6. Server neu starten lassen, dann dieses Werkzeug erneut aufrufen und einen Testanruf mit ruf_an auf die eigene Handynummer machen (vorher als Kontakt anlegen).",
    "",
    done(openai) && (done(telnyx) || (provider !== "telnyx" && done(twilio)))
      ? "Ergebnis: Alle Pflichtvariablen sind gesetzt. Nächster Schritt: Testanruf. Bei Problemen den Diagnosebereich im Dashboard (Telefon › Einrichtung) prüfen."
      : "Ergebnis: Es fehlen noch Variablen (⬜). Führe den Betreiber zum ersten offenen Schritt.",
  ].join("\n");
}

// Preserve the existing module API for consumers.
export { phoneSetupStand as telefonEinrichtungsStand };
