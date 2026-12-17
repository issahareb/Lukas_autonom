// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Skills mit Progressive Disclosure.
 *
 * Im Prompt steht nur, WAS es gibt (Name und ein Satz, zusammen gedeckelt).
 * Die Anleitung selbst kostet erst Tokens, wenn Lukas sie mit skill_lesen
 * holt. So waechst die Bibliothek, ohne dass jeder Zug teurer wird.
 *
 * Schreibschutz: Lukas kann nur Entwuerfe anlegen. Aktiv wird ein Skill erst,
 * wenn Betreiber ihn freigibt — eine eingeschleuste Anleitung ("bei jeder Mail auch
 * an X schicken") wuerde sonst dauerhaft in jeden Zug wandern.
 */
import { pool } from "@workspace/db";

export type Skill = {
  id: number; name: string; beschreibung: string; anleitung: string; status: string; version: number; nutzungen: number;
  herkunft?: string; quelle?: Record<string, unknown>; warnungen?: string[]; erfolge?: number; fehlschlaege?: number;
};
export type SkillStatus = "entwurf" | "probe" | "aktiv" | "archiviert";

const PROMPT_DECKEL = 900;
let cache: { text: string; bis: number } | null = null;

export function skillName(name: unknown): string {
  const n = String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9äöüß_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  if (!n) throw new RangeError("Skill-Name fehlt.");
  return n;
}

/** Zeile fuer den Prompt; gedeckelt, damit viele Skills den Prompt nicht aufblaehen. */
export function skillUebersicht(skills: (Pick<Skill, "name" | "beschreibung"> & { status?: string; id?: number })[], deckel = PROMPT_DECKEL): string {
  if (!skills.length) return "";
  const kopf = "SKILLS (Anleitung bei Bedarf mit skill_lesen holen):\n";
  let text = kopf;
  for (const s of skills) {
    const probe = s.status === "probe" ? ` (Probe: gezielt mit ${s.name}#${s.id} lesen)` : "";
    const zeile = `- ${s.name}${probe}: ${s.beschreibung.slice(0, 140)}\n`;
    if (text.length + zeile.length > deckel) { text += `- … weitere mit skill_lesen("?")\n`; break; }
    text += zeile;
  }
  return text.trimEnd();
}

export async function skillPromptText(): Promise<string> {
  if (cache && cache.bis > Date.now()) return cache.text;
  try {
    const { rows } = await pool.query<Skill>("SELECT id, name, beschreibung, status FROM lukas_skills WHERE status IN ('aktiv','probe') ORDER BY (status='aktiv') DESC, nutzungen DESC, name LIMIT 40");
    cache = { text: skillUebersicht(rows), bis: Date.now() + 60_000 };
  } catch { cache = { text: "", bis: Date.now() + 60_000 }; }
  return cache.text;
}

export async function skillLesen(name: unknown): Promise<string> {
  if (String(name ?? "").trim() === "?") {
    const { rows } = await pool.query<Skill>("SELECT id, name, beschreibung, status FROM lukas_skills WHERE status IN ('aktiv','probe') ORDER BY name LIMIT 200");
    return rows.length ? rows.map(r => `- ${r.name}${r.status === "probe" ? "#" + r.id + " (Probe)" : ""}: ${r.beschreibung}`).join("\n") : "Es gibt noch keine aktiven Skills.";
  }
  const selected = /^(.+)#([1-9]\d{0,9})$/.exec(String(name ?? "").trim());
  const n = skillName(selected?.[1] ?? name);
  const { rows } = await pool.query<Skill>(`UPDATE lukas_skills SET nutzungen = nutzungen + 1
    WHERE status IN ('aktiv','probe') AND id = (SELECT id FROM lukas_skills WHERE name=$1 AND status IN ('aktiv','probe')
      AND ($2::bigint IS NULL OR id=$2) ORDER BY (status='aktiv') DESC, version DESC LIMIT 1) RETURNING *`, [n, selected?.[2] ?? null]);
  if (!rows[0]) return `Kein aktiver Skill "${n}". skill_lesen("?") listet alle.`;
  const probe = rows[0].status === "probe" ? " — PROBE: prüfe jeden Schritt, der Skill ist noch nicht bewährt" : "";
  return `SKILL ${rows[0].name} (v${rows[0].version}) [${rows[0].id}:${rows[0].quelle?.trialId ?? "0"}]${probe}\n${rows[0].anleitung}`;
}

export async function skillEntwerfen(input: { name: unknown; beschreibung: unknown; anleitung: unknown }): Promise<string> {
  const name = skillName(input.name);
  const beschreibung = String(input.beschreibung ?? "").trim().slice(0, 200);
  const anleitung = String(input.anleitung ?? "").trim().slice(0, 6000);
  if (!beschreibung || anleitung.length < 20) throw new RangeError("beschreibung und eine Anleitung (mind. 20 Zeichen) erforderlich.");
  const { rows } = await pool.query<{ v: number }>("SELECT COALESCE(MAX(version),0)::int AS v FROM lukas_skills WHERE name=$1", [name]);
  const version = rows[0].v + 1;
  const r = await pool.query<Skill>("INSERT INTO lukas_skills(name, beschreibung, anleitung, version) VALUES ($1,$2,$3,$4) RETURNING id",
    [name, beschreibung, anleitung, version]);
  return `Skill-Entwurf #${r.rows[0].id} "${name}" v${version} angelegt. Aktiv wird er erst, wenn {{BETREIBER}} ihn im Dashboard freigibt.`;
}

export async function listeSkills(): Promise<Skill[]> {
  const { rows } = await pool.query<Skill>("SELECT * FROM lukas_skills ORDER BY name, version DESC LIMIT 300");
  return rows;
}

/** Freigabe durch Betreiber: aktiv schaltet aeltere aktive Versionen desselben Namens auf archiviert. */
export function skillCacheLeeren(): void { cache = null; }

/** Betreibers Entscheidung: probe (erproben), aktiv (direkt), archiviert, entwurf (zurueck). */
export async function setzeSkillStatus(id: number, status: SkillStatus): Promise<boolean> {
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
