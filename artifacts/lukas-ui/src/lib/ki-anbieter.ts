// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Erinnerungen aus anderen KI-Apps mitbringen: pro Anbieter ein Hinweis, wo
 * man nachschaut, und ein Prompt zum Kopieren. Der Prompt ist bewusst streng
 * formuliert (eine Angabe pro Zeile, nichts erfinden), damit Lukas die
 * Antwort sauber in einzelne Erinnerungen zerlegen kann.
 */
export type KiAnbieter = {
  id: string;
  name: string;
  farbe: string;
  kuerzel: string;
  /** Schluessel in KI_LOGO_PFADE (components/ki-logo.tsx); ohne Logo: Symbol bzw. Kuerzel. */
  logo?: string;
  hinweis: string;
  prompt: string;
  datei?: boolean;
};

const KERN = `Liste alles auf, was du über mich weißt — aus deinen gespeicherten Erinnerungen und aus unseren bisherigen Gesprächen.

Regeln:
- Eine Angabe pro Zeile, jede Zeile beginnt mit "- ".
- Ordne unter diese Überschriften: Persönliches, Beruf & Firma, Projekte, Vorlieben & Arbeitsweise, Wichtige Personen, Sonstiges.
- Nur, was du wirklich weißt. Nichts erfinden, nichts schönen, keine Vermutungen.
- Keine Passwörter, Zugangsdaten oder Kartennummern.
- Ohne Einleitung und ohne Schlusswort, nur die Liste.`;

export function importPrompt(provider: KiAnbieter, t: (key: string, vars?: Record<string, string>) => string) {
  if (provider.id === "claude") return t("{v1}\n- Wenn du frühere Chats durchsuchen kannst, nutze das, bevor du antwortest.", { v1: t(KERN) });
  return t(provider.prompt);
}

export const KI_ANBIETER: KiAnbieter[] = [
  {
    id: "chatgpt", name: "ChatGPT", farbe: "#10a37f", kuerzel: "GPT", logo: "openai",
    hinweis: "Öffne einen neuen Chat mit eingeschalteten Erinnerungen und schick den Prompt ab. Die gespeicherten Erinnerungen findest du außerdem in den Einstellungen unter Personalisierung — die Liste kannst du auch direkt hier einfügen.",
    prompt: KERN,
  },
  {
    id: "claude", name: "Claude", farbe: "#d97757", kuerzel: "C", logo: "claude",
    hinweis: "Starte einen neuen Chat (mit Erinnerung bzw. Suche in früheren Chats, falls aktiviert) und schick den Prompt ab. Nutzt du Projekte, kannst du auch deren Anweisungen und Wissen einfügen.",
    prompt: `${KERN}\n- Wenn du frühere Chats durchsuchen kannst, nutze das, bevor du antwortest.`,
  },
  {
    id: "gemini", name: "Gemini", farbe: "#4285f4", kuerzel: "G", logo: "gemini",
    hinweis: "Neuer Chat, Prompt abschicken. Was du Gemini ausdrücklich gemerkt hast, steht zusätzlich in den Einstellungen unter den gespeicherten Infos — das kannst du ebenfalls einfügen.",
    prompt: KERN,
  },
  {
    id: "copilot", name: "Copilot", farbe: "#0078d4", kuerzel: "Co", logo: "copilot",
    hinweis: "Neuer Chat mit eingeschalteter Personalisierung, dann den Prompt abschicken.",
    prompt: KERN,
  },
  {
    id: "perplexity", name: "Perplexity", farbe: "#20808d", kuerzel: "P", logo: "perplexity",
    hinweis: "Neuer Thread, Prompt abschicken. Gespeicherte Erinnerungen und dein Profil findest du auch in den Einstellungen.",
    prompt: KERN,
  },
  {
    id: "grok", name: "Grok", farbe: "#111111", kuerzel: "X", logo: "grok",
    hinweis: "Neuer Chat mit eingeschalteter Erinnerung, dann den Prompt abschicken.",
    prompt: KERN,
  },
  {
    id: "lukas", name: "Lukas-Export", farbe: "#4f642b", kuerzel: "L",
    hinweis: "Du hattest schon einen Lukas? Lade die Export-Datei (lukas-export-….json) hoch. Du wählst danach aus, was übernommen wird.",
    prompt: "", datei: true,
  },
  {
    id: "sonstige", name: "Sonstige", farbe: "#85877c", kuerzel: "…",
    hinweis: "Eine andere App, ein eigener Agent oder einfach deine Notizen: Schick der KI den Prompt oder füge direkt Text ein, der dich beschreibt.",
    prompt: KERN,
  },
];
