// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Turns the text of an approval into fields a person can read. Nothing may disappear on the way:
 * a field without a known label keeps its own name, and the original stays available in the card.
 */
export type ApprovalField =
  | { art: "zeile" | "text" | "code"; name: string; wert: string }
  | { art: "datei"; name: string; wert: string }
  /** What happens in the browser, one line per step: an action and its object. */
  | { art: "schritte"; name: string; wert: string; schritte: { was: string; womit: string; wo?: string }[] }
  | { art: "zahlung"; name: string; wert: string; karte: number; haendler: string; betrag: number; waehrung: string };
export type ApprovalPreview = {
  form: "mail" | "nachricht" | "link" | "felder" | "text" | "browser";
  /** Link or free text around the fields. */
  text?: string;
  felder: ApprovalField[];
  /** What Lukas is about to do and why, in his own sentence. */
  vorhaben?: string;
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
  auftrag: "Auftrag", plan: "Zeitplan", zeitzone: "Zeitzone", sitzung: "Browsersitzung", schritte: "Das macht Lukas im Browser", vorhaben: "Vorhaben", adresse: "Adresse aus der Wallet",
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

const STEPS: Record<string, [label: string, value: string, where?: string]> = {
  oeffne: ["Öffnet", "url"], klicke: ["Klickt auf", "wahl"], tippe: ["Schreibt", "text", "wahl"], taste: ["Drückt", "taste", "wahl"],
  waehle: ["Wählt", "wert", "wahl"], lade_hoch: ["Lädt hoch", "datei", "wahl"], scrolle: ["Scrollt", "anzahl"], warte: ["Wartet auf", "wahl"],
};
/** The words a person sees on the page instead of the way a program finds them. */
export function plainTarget(selector: string): string {
  const text = /^text=\s*(.+)$/s.exec(selector)?.[1] ?? /text\(\)\s*[=,]\s*("[^"]+"|'[^']+')/.exec(selector)?.[1] ?? /:(?:has-text|text|text-is)\(\s*(.+?)\s*\)/s.exec(selector)?.[1] ??
    /\[(?:aria-label|placeholder|title|alt|value)[*^$~|]?=\s*(["'][^"']+["']|[^\]]+)\]/.exec(selector)?.[1];
  if (text) return text.replace(/^["']|["']$/g, "");
  if (!/#[a-z_]|[[\]=>]|^\.[a-z_]|^\/\/|:nth|^(?:button|input|a|select|textarea|div|span|label|form|li|h[1-6])(?:\.[a-z_]|$)/i.test(selector)) return selector;
  const names = [...selector.matchAll(/[#.]([a-z_][\w-]*)|\[[\w-]+[*^$~|]?=\s*["']?([^"'\]]+)["']?\]/gi)].map(hit => hit[1] ?? hit[2]).join(" ").replace(/[-_]+/g, " ").trim();
  return names || selector;
}
export function plainAddress(address: string): string {
  try { const url = new URL(address); return /^https?:$/.test(url.protocol) && !url.username ? url.host.replace(/^www\./, "") + (url.pathname === "/" ? "" : decodeURI(url.pathname)) + (url.search ? " …" : "") : address; } catch { return address; }
}
/** A plan is shown in readable steps only when every part of it is understood. Otherwise all raw data stays visible. */
function browserPlan(value: Record<string, unknown>): ApprovalField[] | null {
  const { sitzung, schritte, zahlung, adresse, vorhaben, einzelfreigabe, ...rest } = value;
  if ((vorhaben !== undefined && typeof vorhaben !== "string") || (einzelfreigabe !== undefined && typeof einzelfreigabe !== "boolean")) return null;
  if (typeof sitzung !== "string" || !Array.isArray(schritte) || !schritte.length || Object.keys(rest).length) return null;
  const steps = [];
  for (const step of schritte) {
    const known = record(step) && Object.hasOwn(STEPS, String(step.art)) ? STEPS[String(step.art)] : null;
    if (!known) return null;
    const { art: _, ...given } = step as Record<string, unknown>;
    const [was, main, where] = known;
    const others = Object.keys(given).filter(name => name !== main && name !== where && name !== "ms");
    if (others.length) return null;
    // Waiting and scrolling change nothing. They stay in the original data.
    if ((step.art === "warte" || step.art === "scrolle") && schritte.some(other => record(other) && other.art !== "warte" && other.art !== "scrolle")) continue;
    const object = String(given[main] ?? (step.art === "taste" ? "Enter" : ""));
    steps.push(step.art === "warte" ? { was: "Wartet, bis die Seite fertig ist", womit: "" } : step.art === "scrolle" ? { was: "Sieht sich die Seite weiter unten an", womit: "" }
      : { was, womit: main === "wahl" ? plainTarget(object) : main === "url" ? plainAddress(object) : object, ...(where && given[where] ? { wo: plainTarget(String(given[where])) } : {}) });
  }
  const fields: ApprovalField[] = [];
  if (zahlung !== undefined) {
    if (!record(zahlung) || typeof zahlung.karte !== "number" || typeof zahlung.haendler !== "string" || typeof zahlung.betrag !== "number" || typeof zahlung.waehrung !== "string" || Object.keys(zahlung).length !== 4) return null;
    fields.push({ art: "zahlung", name: "zahlung", wert: `${zahlung.betrag} ${zahlung.waehrung}`, karte: zahlung.karte, haendler: zahlung.haendler, betrag: zahlung.betrag, waehrung: zahlung.waehrung });
  }
  fields.push({ art: "schritte", name: "schritte", wert: "", schritte: steps });
  if (adresse !== undefined) fields.push(...field("adresse", adresse));
  return fields;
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
  const plan = tool === "browser_do" ? browserPlan(value) : null;
  if (plan) return { form: "browser", felder: plan, ...(typeof value.vorhaben === "string" && value.vorhaben.trim() ? { vorhaben: value.vorhaben.trim() } : {}) };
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
  const pays = preview.felder.find(item => item.art === "zahlung");
  if (pays) return pays.haendler;
  const hit = preview.felder.find(item => ["to", "an", "nummer", "repo"].includes(item.name));
  return hit?.wert ?? preview.dienst ?? null;
}
