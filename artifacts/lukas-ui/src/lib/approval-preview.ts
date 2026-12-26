// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Turns the text of an approval into fields a person can read. Nothing may disappear on the way:
 * a field without a known label keeps its own name, and the original stays available in the card.
 */
export type ApprovalField =
  | { art: "zeile" | "text" | "code"; name: string; wert: string }
  | { art: "datei"; name: string; wert: string };
export type ApprovalPreview = {
  form: "mail" | "nachricht" | "link" | "felder" | "text";
  /** Link or free text around the fields. */
  text?: string;
  felder: ApprovalField[];
  /** A connected service names itself beside the arguments. */
  dienst?: string;
};

const LINES = new Set(["to", "an", "cc", "bcc", "from", "subject", "betreff", "nummer", "phone", "repo", "title", "titel", "name", "slug", "url", "tool", "server", "plan", "zeitzone"]);
const CODE = new Set(["command", "cmd", "code", "prompt", "patch", "diff"]);

/** German catalogue labels. Everything else shows the name the tool really uses. */
export const FIELD_LABELS: Record<string, string> = {
  to: "An", an: "An", cc: "Kopie", bcc: "Blindkopie", from: "Von", subject: "Betreff", betreff: "Betreff",
  body: "Nachricht", text: "Nachricht", message: "Nachricht", nachricht: "Nachricht", nummer: "Rufnummer", phone: "Rufnummer",
  anlass: "Anlass", repo: "Repository", title: "Titel", titel: "Titel", summary: "Zusammenfassung", reasoning: "Begründung",
  files: "Dateien", paths: "Dateien", command: "Befehl", timeoutSeconds: "Zeitlimit in Sekunden", url: "Adresse", query: "Suche",
  name: "Name", tool: "Werkzeug", server: "Dienst", args: "Angaben", arguments: "Angaben", prompt: "Anweisung",
  beschreibung: "Beschreibung", anleitung: "Anleitung", inhalt: "Inhalt", bereich: "Bereich", oeffentlich: "Öffentlich sichtbar",
  auftrag: "Auftrag", plan: "Zeitplan", zeitzone: "Zeitzone",
};

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function field(name: string, value: unknown): ApprovalField[] {
  // Files of a change: one entry each, with the full new content.
  if (Array.isArray(value) && value.length && value.every(item => record(item) && typeof item.path === "string" && typeof item.content === "string" && Object.keys(item).length === 2)) {
    return value.map(item => ({ art: "datei", name: item.path as string, wert: item.content as string }));
  }
  if (Array.isArray(value) && value.length && value.every(item => typeof item === "string")) return [{ art: "text", name, wert: value.join("\n") }];
  if (typeof value === "object" && value !== null) return [{ art: "code", name, wert: JSON.stringify(value, null, 2) }];
  const text = String(value);
  if (CODE.has(name)) return [{ art: "code", name, wert: text }];
  return [{ art: LINES.has(name) || typeof value !== "string" || (text.length <= 60 && !text.includes("\n")) ? "zeile" : "text", name, wert: text }];
}

export function approvalPreview(tool: string, text: string): ApprovalPreview {
  const mail = tool === "email_send" ? /^An: {6}(.*)\nBetreff: (.*)\n\n([\s\S]*)$/.exec(text) : null;
  if (mail) {
    return { form: "mail", felder: [
      { art: "zeile", name: "to", wert: mail[1] }, { art: "zeile", name: "subject", wert: mail[2] }, { art: "text", name: "body", wert: mail[3] },
    ] };
  }
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { form: /https?:\/\//.test(text) ? "link" : "text", text, felder: [] }; }
  if (!record(value)) return { form: "text", text, felder: [] };
  if (tool === "browser_do") {
    // Preserve all arguments, including unknown ones. Never infer that a
    // click or keypress is harmless from its label or position in the plan.
    const fields = Object.entries(value).flatMap(([name, item]) =>
      name === "schritte" && Array.isArray(item) && item.length
        ? item.map((step, index): ApprovalField => ({
            art: "code", name: `schritte [${index + 1}/${item.length}]`, wert: JSON.stringify(step, null, 2),
          }))
        : field(name, item));
    return { form: "felder", felder: fields };
  }
  const keys = Object.keys(value);
  if (keys.length === 2 && record(value.connector) && record(value.arguments)) {
    const { connector } = value;
    const service = [connector.slug, connector.destination].filter(part => typeof part === "string").join(" · ");
    return { form: "felder", felder: Object.entries(value.arguments).flatMap(([name, item]) => field(name, item)), ...(service ? { dienst: service } : {}) };
  }
  const fields = Object.entries(value).flatMap(([name, item]) => field(name, item));
  return { form: tool === "send_sms" && keys.length === 2 && "an" in value && "text" in value ? "nachricht" : "felder", felder: fields };
}

/** Who or what the action is aimed at, for the headline of the card. */
export function approvalTarget(preview: ApprovalPreview): string | null {
  const hit = preview.felder.find(item => ["to", "an", "nummer", "repo"].includes(item.name));
  return hit?.wert ?? preview.dienst ?? null;
}
