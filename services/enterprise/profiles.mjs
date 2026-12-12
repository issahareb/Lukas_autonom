import { parse } from "yaml";
import { AGENTS } from "./sources.mjs";

// A text-only SKILL.md must stand on its own. Never load a directory or execute hooks.
export function parseSkill(markdown) {
  if (!markdown) return "";
  if (typeof markdown !== "string" || markdown.length > 6000)
    throw Error("Skill too large");
  const parts = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]+)$/.exec(markdown);
  if (
    !parts ||
    /\]\(|<script|\`\`\`|\b(?:scripts|references|assets)\//i.test(parts[2])
  )
    throw Error("Only independent text skills");
  const meta = parse(parts[1], { schema: "failsafe", maxAliasCount: 0 });
  if (
    !meta ||
    typeof meta.name !== "string" ||
    !/^[a-z0-9-]{1,64}$/.test(meta.name) ||
    typeof meta.description !== "string" ||
    !meta.description.trim() ||
    Object.keys(meta).some((k) => !["name", "description"].includes(k))
  )
    throw Error("Unsupported dependencies or metadata");
  return meta.name;
}
export async function saveProfile(c, p, models, limits) {
  if (
    !Object.hasOwn(AGENTS, p.id) ||
    typeof p.instruction !== "string" ||
    p.instruction.length > 3000 ||
    !Array.isArray(p.models) ||
    !p.models.length ||
    !p.models.every((m) => models.includes(m)) ||
    typeof p.automation !== "boolean" ||
    !Number.isInteger(p.rounds) ||
    p.rounds < 1 ||
    p.rounds > limits.maxModelRounds
  )
    throw Error("Invalid profile");
  const skillName = parseSkill(p.skill);
  await c.query(
    `INSERT INTO enterprise_agents VALUES($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT(id) DO UPDATE SET instruction=excluded.instruction,models=excluded.models,rounds=excluded.rounds,automation=excluded.automation,skill=excluded.skill,skill_name=excluded.skill_name`,
    [
      p.id,
      p.instruction,
      p.models,
      p.rounds,
      p.automation,
      p.skill || "",
      skillName,
    ],
  );
}
