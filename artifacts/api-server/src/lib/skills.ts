// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSkillsMessages as localizedCopy } from "../locales/de";
/*
 * Skills with Progressive Disclosure. The prompt just says WHAT there is (name and sentence, capped
 * together). The guide itself costs tokens only when Lukas gets them with skill_reading. So the
 * library is changed without every move getting more expensive. Write protection: Lukas can only
 * create designs. A skill only becomes active when the operator releases it — otherwise a newly
 * introduced manual ("send to X for every mail") would permanently migrate into every train.
 */
import { pool } from "@workspace/db";
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { revisionDigest } from "@workspace/lukas-core/agent/skill-trial";
import { insertRevision, changeRevision as setSkillStatus } from "./skill-revisions";

export type Skill = {
  id: number; name: string; beschreibung: string; anleitung: string; status: string; version: number; nutzungen: number;
  herkunft?: string; quelle?: Record<string, unknown>; warnungen?: string[]; erfolge?: number; fehlschlaege?: number;
};
export type SkillStatus = "entwurf" | "probe" | "aktiv" | "archiviert";

const PROMPT_CAP = 900;
const visible = "(status='aktiv' OR (status='probe' AND herkunft <> 'destilliert'))";
export function released(s: Skill): boolean {
  const release = s.quelle?.release as { digest?: unknown } | undefined;
  // Preserve already active legacy procedures, and verify every new release.
  return s.status !== "aktiv" || release === undefined || release?.digest === revisionDigest(s);
}

export function skillName(name: unknown): string {
  const n = String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9äöüß_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  if (!n) throw new RangeError(localizedCopy.skillNameSkillNameMissing);
  return n;
}

/** Line for the prompt; capped so that many skills do not inflate the prompt. */
export function skillOverview(skills: (Pick<Skill, "name" | "beschreibung"> & { status?: string; id?: number })[], cap = PROMPT_CAP): string {
  if (!skills.length) return "";
  const header = localizedCopy.headerSkillOverviewSkillsGetInstructionsSkillLesen;
  let text = header;
  for (const s of skills) {
    const probe = s.status === "probe" ? localizedCopy.probeSkillOverviewRehearsalReadSpecifically(`${s.name}`, `${s.id}`) : "";
    const line = `- ${s.name}${probe}: ${s.beschreibung.slice(0, 140)}\n`;
    if (text.length + line.length > cap) { text += localizedCopy.skillOverviewMoreSkillLesen; break; }
    text += line;
  }
  return text.trimEnd();
}

export async function skillPromptText(): Promise<string> {
  if (!privateKnowledgeAllowed()) return "";
  try {
    const { rows } = await pool.query<Skill>(`SELECT * FROM lukas_skills WHERE ${visible} ORDER BY (status='aktiv') DESC, nutzungen DESC, name LIMIT 40`);
    return skillOverview(rows.filter(released));
  } catch { return ""; }
}

export async function readSkill(name: unknown, runtime?: { conversation:number; catalog:string[]; inspectOnly:boolean; signal?:AbortSignal }): Promise<string> {
  if (!privateKnowledgeAllowed()) return localizedCopy.skillReadThereAreNoActiveSkills;
  if (String(name ?? "").trim() === "?") {
    const result = await pool.query<Skill>(`SELECT * FROM lukas_skills WHERE ${visible} ORDER BY name LIMIT 200`);
    const rows = result.rows.filter(released);
    return rows.length ? rows.map(r => `- ${r.name}${r.status === "probe" ? "#" + r.id + " (Probe)" : ""}: ${r.beschreibung}`).join("\n") : localizedCopy.skillReadThereAreNoActiveSkills;
  }
  const selected = /^(.+)#([1-9]\d{0,9})$/.exec(String(name ?? "").trim());
  const n = skillName(selected?.[1] ?? name);
  const { rows } = await pool.query<Skill>(`UPDATE lukas_skills SET nutzungen = nutzungen + 1
    WHERE ${visible} AND id = (SELECT id FROM lukas_skills WHERE name=$1 AND ${visible}
      AND ($2::bigint IS NULL OR id=$2) ORDER BY (status='aktiv') DESC, version DESC LIMIT 1) RETURNING *`, [n, selected?.[2] ?? null]);
  if (!rows[0] || !released(rows[0])) return localizedCopy.skillReadNoActiveSkillSkillLesen(`${n}`);
  const probe = rows[0].status === "probe" ? localizedCopy.probeSkillReadSampleCheckEveryStepSkill : "";
  const capability = runtime && privateKnowledgeAllowed()
    ? await (await import("./skill-runtime")).describeSkill(rows[0],runtime.conversation,runtime.catalog,runtime.inspectOnly,runtime.signal)
    : "";
  return `SKILL ${rows[0].name} (v${rows[0].version}) [${rows[0].id}:${rows[0].quelle?.trialId ?? "0"}]${probe}\n${rows[0].anleitung}${capability}`;
}

export async function draftSkill(input: { name: unknown; beschreibung: unknown; anleitung: unknown }): Promise<string> {
  const name = skillName(input.name);
  const description = String(input.beschreibung ?? "").trim().slice(0, 200);
  const guide = String(input.anleitung ?? "").trim().slice(0, 6000);
  if (!description || guide.length < 20) throw new RangeError(localizedCopy.skillDraftDescriptionInstructionsMinimumCharactersAre);
  const { id, version } = await insertRevision({ name, beschreibung: description, anleitung: guide,
    herkunft: "manuell", quelle: {}, warnungen: [] });
  return localizedCopy.skillDraftSkillDesignVCreatedWill(`${id}`, `${name}`, `${version}`);
}

export async function listSkills(): Promise<Skill[]> {
  if (!privateKnowledgeAllowed()) return [];
  const { rows } = await pool.query<Skill>("SELECT * FROM lukas_skills ORDER BY name, version DESC LIMIT 300");
  return rows;
}

/** Compatibility shim. Reload on each turn so a rollback in one process
 * is effective before the next prompt in every other process. */
export function clearSkillCache(): void {}

// Preserve the existing module API for consumers.
export { skillOverview as skillUebersicht };
export { readSkill as skillLesen };
export { draftSkill as skillEntwerfen };
export { listSkills as listeSkills };
export { clearSkillCache as skillCacheLeeren };
export { setSkillStatus, setSkillStatus as setzeSkillStatus };
