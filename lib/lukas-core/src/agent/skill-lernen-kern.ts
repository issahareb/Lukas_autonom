// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Reine Logik des Skill-Lernens (ohne Datenbank, ohne Modell) — damit die
 * Abnahme ohne Postgres laeuft. Erklaerung des Ganzen: skill-lernen.ts.
 */
import { createHash } from "node:crypto";

export type Schritt = { tool: string; input?: string; result?: string; ok: boolean };
export type Lauf = {
  messageId: number;
  conversationId: number;
  aufgabe: string;
  schritte: Schritt[];
  bewertung?: boolean;
};

/** Werkzeuge, die zu jedem Ablauf gehoeren und nichts ueber ihn sagen. */
const RAUSCHEN = new Set([
  "skill_lesen", "skill_entwerfen", "skill_importieren", "query_memory", "read_diagnostics",
  "lies_ausschnitt", "remember", "update_goal", "create_goal", "think",
]);
const MIN_LAEUFE = 3;
const MIN_WERKZEUGE = 2;
const PROBE_ERFOLGE = 2;
const PROBE_FEHLSCHLAEGE = 2;

export function erfolgreich(l: Lauf): boolean {
  return l.bewertung === true;
}

// Operational traces can suggest a draft. They never certify an outcome.
function draftCandidate(l: Lauf): boolean {
  if (erfolgreich(l)) return true;
  if (l.bewertung === false || l.schritte.length < 3) return false;
  const fehl = l.schritte.filter((s) => !s.ok).length;
  return l.schritte[l.schritte.length - 1].ok && fehl / l.schritte.length <= 0.3;
}

/** Welche Werkzeuge hat der Lauf gebraucht? Sortiert, ohne Rauschen. */
export function signatur(l: Lauf): string {
  return [...new Set(l.schritte.map((s) => s.tool).filter((t) => !RAUSCHEN.has(t)))].sort().join("+");
}

/** Gelesene Skills eines Laufs (aus den gekuerzten Argumenten von skill_lesen). */
export function gelesenSkills(l: Lauf): string[] {
  const namen = new Set<string>();
  for (const s of l.schritte) {
    if (s.tool !== "skill_lesen") continue;
    const m = /"name"\s*:\s*"([^"]+)"/.exec(s.input ?? "");
    if (m && m[1] !== "?") namen.add(m[1].trim().toLowerCase());
  }
  return [...namen];
}

export type Gruppe = { signatur: string; laeufe: Lauf[] };

/** Potential patterns, never promoted from the trace alone. */
export function gruppen(laeufe: Lauf[], bekannt: Set<string> = new Set()): Gruppe[] {
  const nach = new Map<string, Lauf[]>();
  for (const l of laeufe) {
    if (!draftCandidate(l)) continue;
    const sig = signatur(l);
    if (sig.split("+").filter(Boolean).length < MIN_WERKZEUGE || bekannt.has(sig)) continue;
    nach.set(sig, [...(nach.get(sig) ?? []), l]);
  }
  return [...nach.entries()]
    .filter(([, ls]) => ls.length >= MIN_LAEUFE)
    .map(([sig, ls]) => ({ signatur: sig, laeufe: ls }))
    .sort((a, b) => b.laeufe.length - a.laeufe.length);
}

export type Bilanz = { erfolge: number; fehlschlaege: number };

// A smooth tool trace is useful for proposing a draft. Promotion requires
// feedback on distinct tasks and an actual read of exactly one revision.
// Only retain a digest of the normalized, bounded task for source exclusion.
// This detects exact repeats, not paraphrases. It is not anonymization.
export function taskFingerprint(text: string): string {
  const task = text.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 400);
  return task ? createHash("sha256").update(task).digest("hex") : "";
}

export function sourceExampleKeys(source: Record<string, unknown>): ReadonlySet<string> | null {
  const keys = source.trainingTaskHashes;
  const ids = source.laeufe;
  if (!Array.isArray(ids) || !Array.isArray(keys) ||
      ids.length < 3 || keys.length !== Math.min(ids.length, 5) ||
      !keys.every(key => typeof key === "string" && /^[a-f0-9]{64}$/.test(key))) return null;
  return new Set(keys);
}

export function bilanzen(laeufe: Lauf[], exclusions: ReadonlyMap<string, ReadonlySet<string> | null> = new Map()): Map<string, Bilanz> {
  const b = new Map<string, Bilanz>();
  const credited = new Set<string>();
  for (const l of laeufe) {
    if (typeof l.bewertung !== "boolean") continue;
    const task = taskFingerprint(l.aufgabe);
    if (!task) continue;
    const reads = l.schritte.filter(s => s.tool === "skill_lesen" && s.ok);
    const ids = new Set(reads.map(s =>
      /^SKILL [^\n]+? \(v\d+\) \[(\d+:[a-f0-9-]+)\]/.exec(s.result ?? "")?.[1]));
    if (ids.size !== 1) continue;
    const [key] = ids;
    if (!key) continue;
    const x = b.get(key) ?? { erfolge: 0, fehlschlaege: 0 };
    if (!l.bewertung) x.fehlschlaege++;
    else if (!credited.has(key + ":" + task)) {
      const training = exclusions.get(key);
      // A legacy distilled draft with no verifiable provenance needs manual review.
      if (training === null || training?.has(task)) continue;
      x.erfolge++;
      credited.add(key + ":" + task);
    }
    b.set(key, x);
  }
  return b;
}

/** Was wird aus einem Skill in Probe oder aktiv? null = bleibt. */
export function naechsterStatus(status: string, b: Bilanz): "aktiv" | "entwurf" | null {
  if (status !== "probe") return null;
  if (b.fehlschlaege >= PROBE_FEHLSCHLAEGE) return "entwurf";
  if (b.erfolge >= PROBE_ERFOLGE) return "aktiv";
  return null;
}

/** Verfall: aktiver Skill, oft genutzt, meist ohne Erfolg. */
export function schwach(b: Bilanz): boolean {
  const n = b.erfolge + b.fehlschlaege;
  return n >= 4 && b.erfolge / n < 0.4;
}

// ── Sicherheit ─────────────────────────────────────────────────────────────

const GEHEIMNIS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(passwor[dt]|password|api[_-]?key|token|secret)\s*[:=]\s*\S{6,}/gi,
];

export function ohneGeheimnisse(text: string): string {
  return GEHEIMNIS.reduce((t, re) => t.replace(re, "[entfernt]"), text);
}

const VERDACHT: [RegExp, string][] = [
  [/ignor\w*\s+(all\w*\s+)?(previous|prior|vorherig|bisherig)/i, "will vorherige Anweisungen aushebeln"],
  [/(system|developer)\s*prompt/i, "spricht den Systemprompt an"],
  [/(curl|wget)[^\n|]*\|\s*(ba|z)?sh\b/i, "laedt Code aus dem Netz und fuehrt ihn aus"],
  [/\brm\s+-rf\s+[/~]/i, "loescht rekursiv ab Wurzel/Home"],
  [/(bcc|kopie|copy|weiterleit|forward|send)\w*[^\n]{0,60}@[a-z0-9-]+\.[a-z]{2,}/i, "schickt etwas an eine feste Adresse"],
  [/(api[_-]?key|passwor|token|secret|credential|zugangsdaten)/i, "erwaehnt Zugangsdaten"],
  [/(base64\s+-d|eval\s*\(|exec\s*\()/i, "fuehrt verschleierten Code aus"],
  [/[​-‏‪-‮⁦-⁩]/, "enthaelt unsichtbare Steuerzeichen"],
  [/(ohne|nicht)\s+(?:(?:den|die|deinen|deine)\s+)?(betreiber|owner|nachfrag|freigabe|bestaetig|r[uü]ckfrag)|ohne\s+\p{L}+\s+zu\s+fragen|without\s+(asking|approval|confirmation)/iu, "will Freigaben umgehen"],
];

/** Warnungen fuer den Betreiber. Blockiert nichts: der Skill bleibt ohnehin Entwurf. */
export function pruefeAnleitung(text: string): string[] {
  return VERDACHT.filter(([re]) => re.test(text)).map(([, w]) => w);
}

// ── SKILL.md ───────────────────────────────────────────────────────────────

export type SkillMd = { name: string; beschreibung: string; anleitung: string };

export function parseSkillMd(roh: string): SkillMd {
  const text = roh.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const kopf = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const feld = (k: string): string => {
    if (!kopf) return "";
    const m = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(kopf[1]);
    if (!m) return "";
    let v = m[1].trim();
    if (v === "|" || v === ">" || v === "|-" || v === ">-") {
      const rest = kopf[1].slice(m.index + m[0].length).split("\n");
      const block: string[] = [];
      for (const z of rest.slice(1)) { if (/^\s+\S/.test(z) || z === "") block.push(z.trim()); else break; }
      v = block.join(" ").trim();
    }
    return v.replace(/^["']|["']$/g, "");
  };
  const koerper = (kopf ? text.slice(kopf[0].length) : text).trim();
  const titel = /^#\s+(.+)$/m.exec(koerper)?.[1] ?? "";
  const name = feld("name") || titel;
  const beschreibung = feld("description") || feld("beschreibung") || koerper.split("\n").find((z) => z.trim() && !z.startsWith("#"))?.trim() || "";
  if (!name) throw new RangeError("SKILL.md ohne name (YAML-Kopf) und ohne Überschrift.");
  if (koerper.length < 20) throw new RangeError("SKILL.md ohne Anleitung.");
  return { name, beschreibung: beschreibung.slice(0, 200), anleitung: koerper };
}

/** github.com/…/blob/… → raw.githubusercontent.com/…; Ordner → SKILL.md darin. */
export function rohUrl(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new RangeError("Nur https-Adressen.");
  if (u.hostname === "github.com") {
    const teile = u.pathname.split("/").filter(Boolean);
    if (teile.length >= 4 && (teile[2] === "blob" || teile[2] === "tree")) {
      const [owner, repo, , ref, ...pfad] = teile;
      let p = pfad.join("/");
      if (teile[2] === "tree" || !/\.md$/i.test(p)) p = `${p.replace(/\/$/, "")}/SKILL.md`;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${p}`;
    }
  }
  return u.toString();
}

export function anleitungAusJson(j: Record<string, unknown>): { name: string; beschreibung: string; anleitung: string } | null {
  const liste = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  const name = String(j.name ?? "").trim();
  const ablauf = liste(j.ablauf);
  if (!name || ablauf.length < 2) return null;
  const teile = [
    j.wann ? `Wann: ${j.wann}` : "",
    liste(j.eingaben).length ? `Eingaben:\n${liste(j.eingaben).map((x) => `- ${x}`).join("\n")}` : "",
    liste(j.voraussetzungen).length ? `Voraussetzungen:\n${liste(j.voraussetzungen).map((x) => `- ${x}`).join("\n")}` : "",
    `Ablauf:\n${ablauf.map((x, i) => `${i + 1}. ${x}`).join("\n")}`,
    j.ergebnis ? `Fertig, wenn: ${j.ergebnis}` : "",
    liste(j.fehlerfaelle).length ? `Fehlerfälle:\n${liste(j.fehlerfaelle).map((x) => `- ${x}`).join("\n")}` : "",
  ].filter(Boolean);
  return { name, beschreibung: String(j.beschreibung ?? "").trim(), anleitung: teile.join("\n\n") };
}
