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

export type Skill = {
  id: number; name: string; beschreibung: string; anleitung: string; status: string; version: number; nutzungen: number;
  herkunft?: string; quelle?: Record<string, unknown>; warnungen?: string[]; erfolge?: number; fehlschlaege?: number;
};
export type SkillStatus = "entwurf" | "probe" | "aktiv" | "archiviert";

const PROMPT_CAP = 900;
let cache: { text: string; bis: number } | null = null;

export function skillName(name: unknown): string {
  const n = String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9äöüß_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  if (!n) throw new RangeError(localizedCopy.skillNameSkillNameMissing);
  return n;
}

/** Line for the prompt; capped so that many skills do not inflate the prompt. */
function skillOverview(skills: (Pick<Skill, "name" | "beschreibung"> & { status?: string; id?: number })[], cap = PROMPT_CAP): string {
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
  if (cache && cache.bis > Date.now()) return cache.text;
  try {
    const { rows } = await pool.query<Skill>("SELECT id, name, beschreibung, status FROM lukas_skills WHERE status IN ('aktiv','probe') ORDER BY (status='aktiv') DESC, nutzungen DESC, name LIMIT 40");
    cache = { text: skillOverview(rows), bis: Date.now() + 60_000 };
  } catch { cache = { text: "", bis: Date.now() + 60_000 }; }
  return cache.text;
}

async function skillRead(name: unknown): Promise<string> {
  if (String(name ?? "").trim() === "?") {
    const { rows } = await pool.query<Skill>("SELECT id, name, beschreibung, status FROM lukas_skills WHERE status IN ('aktiv','probe') ORDER BY name LIMIT 200");
    return rows.length ? rows.map(r => `- ${r.name}${r.status === "probe" ? "#" + r.id + " (Probe)" : ""}: ${r.beschreibung}`).join("\n") : localizedCopy.skillReadThereAreNoActiveSkills;
  }
  const selected = /^(.+)#([1-9]\d{0,9})$/.exec(String(name ?? "").trim());
  const n = skillName(selected?.[1] ?? name);
  const { rows } = await pool.query<Skill>(`UPDATE lukas_skills SET nutzungen = nutzungen + 1
    WHERE status IN ('aktiv','probe') AND id = (SELECT id FROM lukas_skills WHERE name=$1 AND status IN ('aktiv','probe')
      AND ($2::bigint IS NULL OR id=$2) ORDER BY (status='aktiv') DESC, version DESC LIMIT 1) RETURNING *`, [n, selected?.[2] ?? null]);
  if (!rows[0]) return localizedCopy.skillReadNoActiveSkillSkillLesen(`${n}`);
  const probe = rows[0].status === "probe" ? localizedCopy.probeSkillReadSampleCheckEveryStepSkill : "";
  return `SKILL ${rows[0].name} (v${rows[0].version}) [${rows[0].id}:${rows[0].quelle?.trialId ?? "0"}]${probe}\n${rows[0].anleitung}`;
}

async function skillDraft(input: { name: unknown; beschreibung: unknown; anleitung: unknown }): Promise<string> {
  const name = skillName(input.name);
  const description = String(input.beschreibung ?? "").trim().slice(0, 200);
  const guide = String(input.anleitung ?? "").trim().slice(0, 6000);
  if (!description || guide.length < 20) throw new RangeError(localizedCopy.skillDraftDescriptionInstructionsMinimumCharactersAre);
  const { rows } = await pool.query<{ v: number }>("SELECT COALESCE(MAX(version),0)::int AS v FROM lukas_skills WHERE name=$1", [name]);
  const version = rows[0].v + 1;
  const r = await pool.query<Skill>("INSERT INTO lukas_skills(name, beschreibung, anleitung, version) VALUES ($1,$2,$3,$4) RETURNING id",
    [name, description, guide, version]);
  return localizedCopy.skillDraftSkillDesignVCreatedWill(`${r.rows[0].id}`, `${name}`, `${version}`);
}

async function listSkills(): Promise<Skill[]> {
  const { rows } = await pool.query<Skill>("SELECT * FROM lukas_skills ORDER BY name, version DESC LIMIT 300");
  return rows;
}

/** Operator approval: active switches older active versions of the same name to archived. */
function skillCacheClear(): void { cache = null; }

/** Operators decision: sample (retest), active (direct), archived, draft (back). */
async function setSkillStatus(id: number, status: SkillStatus): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<Skill>("SELECT * FROM lukas_skills WHERE id=$1 FOR UPDATE", [id]);
    if (!rows[0]) { await client.query("ROLLBACK"); return false; }
    if (status === "aktiv") await client.query("UPDATE lukas_skills SET status='archiviert', updated_at=now() WHERE name=$1 AND status='aktiv' AND id<>$2", [rows[0].name, id]);
    await client.query("UPDATE lukas_skills SET status=$2, updated_at=now(), quelle=CASE WHEN $2='probe' THEN quelle || jsonb_build_object('trialId', gen_random_uuid()::text) ELSE quelle END WHERE id=$1", [id, status]);
    await client.query("COMMIT");
    cache = null;
    return true;
  } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; }
  finally { client.release(); }
}

// Preserve the existing module API for consumers.
export { skillOverview as skillUebersicht };
export { skillRead as skillLesen };
export { skillDraft as skillEntwerfen };
export { listSkills as listeSkills };
export { skillCacheClear as skillCacheLeeren };
export { setSkillStatus as setzeSkillStatus };
