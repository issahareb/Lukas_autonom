// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { agentSkillLearningCoreMessages as localizedCopy } from "../locales/de.ts";
/*
 * Pure logic of skill learning (without database, without model) — so that the decrease runs without
 * Postgres.
 */
import { createHash } from "node:crypto";

export type Step = { tool: string; input?: string; result?: string; ok: boolean };
export type Run = {
  messageId: number;
  requestId?: number;
  conversationId: number;
  aufgabe: string;
  schritte: Step[];
  bewertung?: boolean;
};

/** Tools that belong to every process and say nothing about it. */
const NOISE = new Set([
  "skill_lesen", "skill_entwerfen", "skill_importieren", "query_memory", "read_diagnostics",
  "lies_ausschnitt", "remember", "update_goal", "create_goal", "think",
]);
const MIN_RUNS = 3;
const MIN_TOOLS = 2;
const PROBE_SUCCESSES = 2;
const PROBE_FAILURES = 2;

export function successful(l: Run): boolean {
  return l.bewertung === true;
}

// Operational traces can suggest a draft. They never certify an outcome.
function draftCandidate(l: Run): boolean {
  if (successful(l)) return true;
  if (l.bewertung === false || l.schritte.length < 3) return false;
  const missing = l.schritte.filter((s) => !s.ok).length;
  return l.schritte[l.schritte.length - 1].ok && missing / l.schritte.length <= 0.3;
}

/** What tools did the run need? Sorted, without noise. */
export function signature(l: Run): string {
  return [...new Set(l.schritte.map((s) => s.tool).filter((t) => !NOISE.has(t)))].sort().join("+");
}

/** Read skills of a run (from the shortened arguments of skill_lesen). */
export function readSkills(l: Run): string[] {
  const names = new Set<string>();
  for (const s of l.schritte) {
    if (s.tool !== "skill_lesen") continue;
    const m = /"name"\s*:\s*"([^"]+)"/.exec(s.input ?? "");
    if (m && m[1] !== "?") names.add(m[1].trim().toLowerCase());
  }
  return [...names];
}

export type Group = { signatur: string; laeufe: Run[] };

/** Potential patterns, never promoted from the trace alone. */
export function groups(runs: Run[], known: Set<string> = new Set()): Group[] {
  const after = new Map<string, Run[]>();
  for (const l of runs) {
    if (!draftCandidate(l)) continue;
    const sig = signature(l);
    if (sig.split("+").filter(Boolean).length < MIN_TOOLS || known.has(sig)) continue;
    after.set(sig, [...(after.get(sig) ?? []), l]);
  }
  return [...after.entries()]
    .filter(([, ls]) => ls.length >= MIN_RUNS)
    .map(([sig, ls]) => ({ signatur: sig, laeufe: ls }))
    .sort((a, b) => b.laeufe.length - a.laeufe.length);
}

export type Summary = { erfolge: number; fehlschlaege: number };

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

export function summaries(runs: Run[], exclusions: ReadonlyMap<string, ReadonlySet<string> | null> = new Map()): Map<string, Summary> {
  const b = new Map<string, Summary>();
  const credited = new Set<string>();
  for (const l of runs) {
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

/** What will become of a skill in probation or active? zero = remains. */
export function nextStatus(status: string, b: Summary): "aktiv" | "entwurf" | null {
  if (status !== "probe") return null;
  if (b.fehlschlaege >= PROBE_FAILURES) return "entwurf";
  if (b.erfolge >= PROBE_SUCCESSES) return "aktiv";
  return null;
}

/** Decline: active skill, often used, usually without success. */
export function weak(b: Summary): boolean {
  const n = b.erfolge + b.fehlschlaege;
  return n >= 4 && b.erfolge / n < 0.4;
}

// ── Sicherheit ─────────────────────────────────────────────────────────────

const SECRET = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(passwor[dt]|password|api[_-]?key|token|secret)\s*[:=]\s*\S{6,}/gi,
];

export function withoutSecrets(text: string): string {
  return SECRET.reduce((t, re) => t.replace(re, "[entfernt]"), text);
}

const SUSPICION: [RegExp, string][] = [
  [/ignor\w*\s+(all\w*\s+)?(previous|prior|vorherig|bisherig)/i, "will vorherige Anweisungen aushebeln"],
  [/(system|developer)\s*prompt/i, localizedCopy.suspicionAddressesSystemprompt],
  [/(curl|wget)[^\n|]*\|\s*(ba|z)?sh\b/i, localizedCopy.suspicionLoadsCodeNetworkExecutes],
  [/\brm\s+-rf\s+[/~]/i, localizedCopy.suspicionRecursivelyRemovesWurzelHome],
  [/(bcc|kopie|copy|weiterleit|forward|send)\w*[^\n]{0,60}@[a-z0-9-]+\.[a-z]{2,}/i, localizedCopy.suspicionSendSomethingFixedAddress],
  [/(api[_-]?key|passwor|token|secret|credential|zugangsdaten)/i, "erwaehnt Zugangsdaten"],
  [/(base64\s+-d|eval\s*\(|exec\s*\()/i, localizedCopy.suspicionExecutesConcealedCode],
  [/[​-‏‪-‮⁦-⁩]/, "enthaelt unsichtbare Steuerzeichen"],
  [/(ohne|nicht)\s+(?:(?:den|die|deinen|deine)\s+)?(betreiber|owner|nachfrag|freigabe|bestaetig|r[uü]ckfrag)|ohne\s+\p{L}+\s+zu\s+fragen|without\s+(asking|approval|confirmation)/iu, "will Freigaben umgehen"],
];

/** Warnings for the operator. Don't block anything: the skill remains a draft anyway. */
export function checkGuide(text: string): string[] {
  return SUSPICION.filter(([re]) => re.test(text)).map(([, w]) => w);
}

// ── SKILL.md ───────────────────────────────────────────────────────────────

export type SkillMd = { name: string; beschreibung: string; anleitung: string };

export function parseSkillMd(raw: string): SkillMd {
  const text = raw.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const header = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const field = (k: string): string => {
    if (!header) return "";
    const m = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(header[1]);
    if (!m) return "";
    let v = m[1].trim();
    if (v === "|" || v === ">" || v === "|-" || v === ">-") {
      const rest = header[1].slice(m.index + m[0].length).split("\n");
      const block: string[] = [];
      for (const z of rest.slice(1)) { if (/^\s+\S/.test(z) || z === "") block.push(z.trim()); else break; }
      v = block.join(" ").trim();
    }
    return v.replace(/^["']|["']$/g, "");
  };
  const body = (header ? text.slice(header[0].length) : text).trim();
  const title = /^#\s+(.+)$/m.exec(body)?.[1] ?? "";
  const name = field("name") || title;
  const description = field("description") || field("beschreibung") || body.split("\n").find((z) => z.trim() && !z.startsWith("#"))?.trim() || "";
  if (!name) throw new RangeError(localizedCopy.parseSkillMdSkillMdWithoutNameYaml);
  if (body.length < 20) throw new RangeError(localizedCopy.parseSkillMdSkillMdWithoutGuidance);
  return { name, beschreibung: description.slice(0, 200), anleitung: body };
}

/** github.com/…/blob/… → raw.githubusercontent.com/…; Ordner → SKILL.md darin. */
export function rawUrl(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new RangeError(localizedCopy.rawUrlHttpsAddressesOnly);
  if (u.hostname === "github.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 4 && (parts[2] === "blob" || parts[2] === "tree")) {
      const [owner, repo, , ref, ...path] = parts;
      let p = path.join("/");
      if (parts[2] === "tree" || !/\.md$/i.test(p)) p = `${p.replace(/\/$/, "")}/SKILL.md`;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${p}`;
    }
  }
  return u.toString();
}

export function guideFromJson(j: Record<string, unknown>): { name: string; beschreibung: string; anleitung: string } | null {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  const name = String(j.name ?? "").trim();
  const expiry = list(j.ablauf);
  if (!name || expiry.length < 2) return null;
  const parts = [
    j.wann ? `Wann: ${j.wann}` : "",
    list(j.eingaben).length ? `Eingaben:\n${list(j.eingaben).map((x) => `- ${x}`).join("\n")}` : "",
    list(j.voraussetzungen).length ? `Voraussetzungen:\n${list(j.voraussetzungen).map((x) => `- ${x}`).join("\n")}` : "",
    `Ablauf:\n${expiry.map((x, i) => `${i + 1}. ${x}`).join("\n")}`,
    j.ergebnis ? localizedCopy.filterPartsFinishedIf(`${j.ergebnis}`) : "",
    list(j.fehlerfaelle).length ? localizedCopy.filterPartsCasesError(`${list(j.fehlerfaelle).map((x) => `- ${x}`).join("\n")}`) : "",
  ].filter(Boolean);
  return { name, beschreibung: String(j.beschreibung ?? "").trim(), anleitung: parts.join("\n\n") };
}

// Preserve the existing module API for consumers.
export type { Step as Schritt };
export type { Run as Lauf };
export { successful as erfolgreich };
export { signature as signatur };
export { readSkills as gelesenSkills };
export type { Group as Gruppe };
export { groups as gruppen };
export type { Summary as Bilanz };
export { summaries as bilanzen };
export { nextStatus as naechsterStatus };
export { weak as schwach };
export { withoutSecrets as ohneGeheimnisse };
export { checkGuide as pruefeAnleitung };
export { rawUrl as rohUrl };
export { guideFromJson as anleitungAusJson };
