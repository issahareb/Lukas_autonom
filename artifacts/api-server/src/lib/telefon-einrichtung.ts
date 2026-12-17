// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Telefonie-Einrichtung fuer neue Betreiber.
 *
 * Jede Installation bringt ihren eigenen Anbieter, ihre eigene Nummer und
 * ihre eigenen Schluessel mit — alles als Servervariablen, nichts im Code.
 * Dieses Werkzeug sagt Lukas, was schon gesetzt ist und was fehlt (nur
 * Namen, nie Werte), und liefert die Schritte, damit er den Betreiber sauber
 * durch die Einrichtung fuehren kann.
 */
type Stand = { name: string; gesetzt: boolean; wozu: string };

const gesetzt = (n: string) => !!process.env[n]?.trim();

function oeffentlicheAdresse(): string | null {
  const roh = process.env.LUKAS_PUBLIC_URL?.trim() || (process.env.RAILWAY_PUBLIC_DOMAIN?.trim() ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim()}` : "");
  try { return roh ? new URL(roh).origin : null; } catch { return null; }
}

export function telefonEinrichtungsStand(): string {
  const anbieter = (process.env.LUKAS_TELEFON_ANBIETER ?? "").trim() || null;
  const telnyx: Stand[] = [
    { name: "LUKAS_TELEFON_ANBIETER", gesetzt: anbieter === "telnyx", wozu: "auf telnyx setzen" },
    { name: "TELNYX_API_KEY", gesetzt: gesetzt("TELNYX_API_KEY"), wozu: "Telnyx-Portal › API Keys" },
    { name: "TELNYX_NUMMER", gesetzt: gesetzt("TELNYX_NUMMER"), wozu: "gekaufte Rufnummer im Format +49…" },
    { name: "TELNYX_APP_ID", gesetzt: gesetzt("TELNYX_APP_ID"), wozu: "ID der TeXML-Anwendung" },
    { name: "TELNYX_PUBLIC_KEY", gesetzt: gesetzt("TELNYX_PUBLIC_KEY"), wozu: "Telnyx-Portal › Public Key (Signaturprüfung)" },
  ];
  const twilio: Stand[] = [
    { name: "TWILIO_ACCOUNT_SID", gesetzt: gesetzt("TWILIO_ACCOUNT_SID"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_AUTH_TOKEN", gesetzt: gesetzt("TWILIO_AUTH_TOKEN"), wozu: "Twilio-Konsole" },
    { name: "TWILIO_NUMMER", gesetzt: gesetzt("TWILIO_NUMMER"), wozu: "gekaufte Rufnummer im Format +49…" },
  ];
  const openai: Stand[] = [
    { name: "OPENAI_API_KEY", gesetzt: gesetzt("OPENAI_API_KEY") || gesetzt("AI_INTEGRATIONS_OPENAI_API_KEY"), wozu: "OpenAI-Plattform › API Keys (Live-Stimme)" },
    { name: "OPENAI_PROJECT_ID", gesetzt: gesetzt("OPENAI_PROJECT_ID"), wozu: "proj_… aus den Projekteinstellungen" },
    { name: "OPENAI_WEBHOOK_SECRET", gesetzt: gesetzt("OPENAI_WEBHOOK_SECRET"), wozu: "Signaturschlüssel des Webhooks (whsec_…)" },
    { name: "LUKAS_PUBLIC_URL", gesetzt: gesetzt("LUKAS_PUBLIC_URL") || gesetzt("RAILWAY_PUBLIC_DOMAIN"), wozu: "öffentliche https-Adresse dieser Lukas-Installation" },
  ];
  const adresse = oeffentlicheAdresse();
  const zeile = (s: Stand) => `- ${s.gesetzt ? "✅" : "⬜"} ${s.name} — ${s.wozu}`;
  const fertig = (l: Stand[]) => l.every((s) => s.gesetzt);

  return [
    "TELEFON-EINRICHTUNG — Stand dieser Installation (nur Namen, keine Werte):",
    `Anbieter: ${anbieter ?? "noch nicht gewählt (Standard wäre twilio)"}`,
    "",
    "Telnyx (empfohlen für deutsche Nummern, GPT-Live über SIP):",
    ...telnyx.map(zeile),
    "",
    "Twilio (Alternative):",
    ...twilio.map(zeile),
    "",
    "OpenAI Live-Stimme und Adresse:",
    ...openai.map(zeile),
    "",
    `Webhook-Adressen: ${adresse
      ? `Telnyx TeXML Voice URL: ${adresse}/api/telefon/telnyx/texml (POST) · Status-Callback: ${adresse}/api/telefon/telnyx/status · OpenAI-Webhook: ${adresse}/api/telefon/eingehend mit Ereignis live.transport.incoming`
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
    fertig(openai) && (fertig(telnyx) || (anbieter !== "telnyx" && fertig(twilio)))
      ? "Ergebnis: Alle Pflichtvariablen sind gesetzt. Nächster Schritt: Testanruf. Bei Problemen den Diagnosebereich im Dashboard (Telefon › Einrichtung) prüfen."
      : "Ergebnis: Es fehlen noch Variablen (⬜). Führe den Betreiber zum ersten offenen Schritt.",
  ].join("\n");
}
