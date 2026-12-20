// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pluginEnabled } from "./access-policy.mjs";
import { ohneGeheimnisse as withoutSecrets } from "./dist/knowledge.mjs";
import yaml from "js-yaml";
import crypto from "node:crypto";
import { AGENT_IDS } from "./sources.mjs";
import { hosts, writable, kinds, normalize, verify } from "./plugins.mjs";
import { available } from "./mcp.mjs";
export const schema = `
 ALTER TABLE enterprise_history ADD COLUMN IF NOT EXISTS refs text[] NOT NULL DEFAULT '{}';
 ALTER TABLE enterprise_history ADD COLUMN IF NOT EXISTS peers text[] NOT NULL DEFAULT '{}';
 ALTER TABLE enterprise_history ADD COLUMN IF NOT EXISTS speaker text;
 ALTER TABLE enterprise_history ADD COLUMN IF NOT EXISTS model text;
 CREATE TABLE IF NOT EXISTS enterprise_preferences(user_id text REFERENCES enterprise_users(id) ON DELETE CASCADE,agent text,model text NOT NULL,PRIMARY KEY(user_id,agent));
 CREATE TABLE IF NOT EXISTS enterprise_plugins(user_id text REFERENCES enterprise_users(id) ON DELETE CASCADE,kind text,secret text NOT NULL,verified_at timestamptz,PRIMARY KEY(user_id,kind));
 CREATE TABLE IF NOT EXISTS enterprise_skills(id text PRIMARY KEY, user_id text REFERENCES enterprise_users(id) ON DELETE CASCADE,agent text NOT NULL,name text NOT NULL,instructions text NOT NULL,active boolean DEFAULT true,UNIQUE(user_id,agent,name));
 ALTER TABLE enterprise_skills ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
 ALTER TABLE enterprise_skills ADD COLUMN IF NOT EXISTS previous_instructions text;
 CREATE INDEX IF NOT EXISTS enterprise_history_user_agent ON enterprise_history(user_id,agent,channel,id);
`;
export async function invalidate(
  c,
  { user, agent, document, slack = false } = {},
) {
  await c.query("UPDATE enterprise_policy SET version=version+1 WHERE id=1");
  // Propagate source references through subsequent turns. Only retire affected contexts.
  if (document)
    await c.query(
      "DELETE FROM enterprise_history WHERE $1=ANY(refs) OR (speaker IS NULL AND agent IN ('knowledge','analyst','writer'))",
      [document],
    );
  if (user)
    await c.query(
      "DELETE FROM enterprise_history WHERE user_id=$1 AND ($2::text IS NULL OR agent=$2 OR $2=ANY(peers)) AND (NOT $3 OR channel LIKE 'slack%')",
      [user, agent || null, slack],
    );
  if (slack && !user)
    await c.query("DELETE FROM enterprise_history WHERE channel LIKE 'slack%'");
}
export function parseSkill(raw, name) {
  if (typeof raw !== "string" || raw.length > 16000 || raw.includes("\0"))
    throw Error("Invalid skill");
  let text = raw
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .trim();
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---\n", 4);
    if (end < 0 || end > 3000) throw Error("Invalid frontmatter");
    const meta = yaml.load(text.slice(4, end), {
      schema: yaml.JSON_SCHEMA,
      maxAliasCount: 0,
    });
    name = name || meta?.name;
    text = text.slice(end + 5).trim();
  }
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 64 ||
    !text ||
    text.length > 12000
  )
    throw Error("Invalid skill");
  if (withoutSecrets(name) !== name || withoutSecrets(text) !== text)
    throw Error("Skill contains credentials");
  return { name: name.trim(), instructions: text };
}
export function preferences(models, rows) {
  return Object.fromEntries(
    AGENT_IDS.map((k) => {
      const configured = rows.find((x) => x.agent === k)?.model;
      return [
        k,
        configured?.startsWith("own:") || models.includes(configured)
          ? configured
          : "auto",
      ];
    }),
  );
}
export function workspace({
  registry,
  q,
  transaction,
  audit,
  models,
  json,
  body,
  plugins,
}) {
  const prefs = async (uid) =>
    preferences(
      await registry.choices(uid),
      (
        await q(
          "SELECT agent,model FROM enterprise_preferences WHERE user_id=$1",
          [uid],
        )
      ).rows,
    );
  const skills = async (uid) =>
    (
      await q(
        "SELECT id,name,agent,active,instructions,revision,previous_instructions IS NOT NULL AS reversible FROM enterprise_skills WHERE user_id=$1 ORDER BY name",
        [uid],
      )
    ).rows;
  async function info(user) {
    const [settings, list, connections, usage, transcript] = await Promise.all([
      prefs(user.id),
      skills(user.id),
      plugins.view(user),
      q(
        "SELECT count(*)::int AS total,count(*) FILTER(WHERE user_id=$1)::int AS own FROM enterprise_runs WHERE created_at>=date_trunc('day',now())",
        [user.id],
      ),
      q(
        "SELECT agent,channel,role,body,peers,speaker,model FROM enterprise_history WHERE user_id=$1 AND (channel='web' OR channel LIKE 'web:%') ORDER BY id DESC LIMIT 100",
        [user.id],
      ),
    ]);
    const allowed = user.agents;
    return {
      settings,
      models: await registry.choices(user.id),
      modelCatalog: await registry.view(user),
      skills: list.filter((s) => allowed.includes(s.agent)),
      plugins: connections,
      usage: usage.rows[0],
      hosts,
      mcpServers: pluginEnabled("mcp") && allowed.includes("mcp") ? available : [],
      writable,
      history: transcript.rows
        .reverse()
        .filter(
          (row) =>
            allowed.includes(row.agent) &&
            row.peers.every((k) => allowed.includes(k)),
        ),
      connections: {
        knowledge: true,
        ...Object.fromEntries(
          Object.entries(connections).map(([k, v]) => [k, v.configured]),
        ),
      },
      slack: !!connections.slack?.configured,
    };
  }
  async function handle(path, req, res, user) {
    const p = JSON.parse(await body(req, 80000));
    const reject = (s, code = 400) => json(res, code, { error: s });
    const uid = user.id,
      agent = p.agent,
      kind = p.kind;
    const granted = (k) => user.agents.includes(k) && AGENT_IDS.includes(k);
    if (path === "/api/plugin") {
      if (
        !kinds.includes(kind) ||
        (!pluginEnabled(kind) && p.action !== "disconnect") ||
        (kind === "slack" ? user.role !== "owner" : !granted(kind))
      )
        return reject("Keine Freigabe für diese Verbindung.", 403);
      const view = (await plugins.view(user))[kind];
      if (view.managed && p.action !== "test")
        return reject("Dieser Anschluss wird vom Betreiber verwaltet.");
      if (!writable && p.action !== "test")
        return reject("Verschlüsselung ist nicht eingerichtet.");
      if (p.action === "disconnect") {
        await transaction(async (c) => {
          // Use the same lock order as enrollment. A pending probe must
          // observe the policy change before it could save its result.
          await c.query("SELECT version FROM enterprise_policy WHERE id=1 FOR UPDATE");
          await c.query(
            "DELETE FROM enterprise_plugins WHERE user_id=$1 AND kind=$2",
            [uid, kind],
          );
          await invalidate(
            c,
            kind === "slack" ? { slack: true } : { user: uid, agent: kind },
          );
        });
      } else {
        try {
          if (!["test", "connect"].includes(p.action)) throw Error();
          if (
            p.action === "test" &&
            (view.local || !view.configured || kind === "slack")
          )
            return reject("Zum Prüfen in Slack /lukas help eingeben.");
          const version = (await q("SELECT version FROM enterprise_policy WHERE id=1")).rows[0]?.version;
          // Recheck the version as well as time-based expiry. Disabling a user
          // while verification is in flight must not persist a fresh secret.
          const authorize = async (client) => {
            if (version == null || !pluginEnabled(kind)) return false;
            const query = client ? client.query.bind(client) : q;
            const current = await query(
              `SELECT 1 FROM enterprise_users u CROSS JOIN enterprise_policy p
                WHERE p.id=1 AND p.version=$1 AND u.id=$2 AND u.active
                  AND u.expires_at>clock_timestamp()
                  AND CASE WHEN $3='slack' THEN u.role='owner' ELSE $3=ANY(u.agents) END
                ${client ? "FOR SHARE OF u FOR UPDATE OF p" : ""}`,
              [version, uid, kind],
            );
            return current.rows.length === 1;
          };
          const data =
            p.action === "test"
              ? await plugins.config(uid, kind)
              : normalize(kind, p);
          await verify(kind, data, authorize);
          await transaction(async (c) => {
            if (!(await authorize(c))) throw Error("Connection access changed");
            if (p.action === "connect") {
              await plugins.save(c, uid, kind, data);
              await invalidate(
                c,
                kind === "slack" ? { slack: true } : { user: uid, agent: kind },
              );
            } else
              await c.query(
                "UPDATE enterprise_plugins SET verified_at=now() WHERE user_id=$1 AND kind=$2",
                [uid, kind],
              );
          });
        } catch {
          return reject(
            "Verbindung fehlgeschlagen. Zugang, Freigaben und IDs prüfen. Es wurde nichts übernommen.",
          );
        }
      }
      await audit(user, kind, "plugin_" + p.action);
    } else if (path === "/api/skill") {
      if (p.action === "install") {
        if (!granted(agent)) return reject("Keine Agentenfreigabe.", 403);
        let parsed;
        try {
          parsed = parseSkill(p.raw, p.name);
        } catch {
          return reject(
            "Name und Anweisungen prüfen. Maximal 12.000 Zeichen nach dem Kopfbereich.",
          );
        }
        const { name, instructions } = parsed;
        await transaction(async (c) => {
          await c.query(
            "SELECT id FROM enterprise_users WHERE id=$1 FOR UPDATE",
            [uid],
          );
          const count = await c.query(
            "SELECT count(*)::int n FROM enterprise_skills WHERE user_id=$1",
            [uid],
          );
          if (count.rows[0].n >= 30) throw Error();
          await c.query(
            "INSERT INTO enterprise_skills(id,user_id,agent,name,instructions,active) VALUES($1,$2,$3,$4,$5,false)",
            [crypto.randomUUID(), uid, agent, name, instructions],
          );
        });
      } else if (["enable", "disable", "remove", "revise", "rollback"].includes(p.action)) {
        await transaction(async (c) => {
          // Serialize competing activations before locking individual skills.
          await c.query("SELECT id FROM enterprise_users WHERE id=$1 FOR UPDATE", [uid]);
          const row = (
            await c.query(
              "SELECT agent,name,revision,instructions,previous_instructions FROM enterprise_skills WHERE id=$1 AND user_id=$2 FOR UPDATE",
              [p.id, uid],
            )
          ).rows[0];
          if (!row || !granted(row.agent)) throw Error();
          if (p.action === "enable" && (p.revision ?? 1) !== row.revision)
            throw Error("Review current revision first");
          if (p.action === "revise" || p.action === "rollback") {
            if (p.revision !== row.revision) throw Error("Stale skill revision");
            const raw = p.action === "rollback" ? row.previous_instructions : p.raw;
            const next = parseSkill(raw, row.name);
            if (next.instructions === row.instructions) throw Error("Unchanged skill");
            await c.query(
              `UPDATE enterprise_skills SET previous_instructions=instructions,
               instructions=$3, revision=revision+1, active=false WHERE id=$1 AND user_id=$2`,
              [p.id, uid, next.instructions],
            );
          } else if (p.action === "remove")
            await c.query(
              "DELETE FROM enterprise_skills WHERE id=$1 AND user_id=$2",
              [p.id, uid],
            );
          else {
            await c.query(
              "UPDATE enterprise_skills SET active=false WHERE agent=$1 AND user_id=$2 AND $3",
              [row.agent, uid, p.action === "enable"],
            );
            await c.query(
              "UPDATE enterprise_skills SET active=$1 WHERE id=$2",
              [p.action === "enable", p.id],
            );
          }
          await invalidate(c, { user: uid, agent: row.agent });
        });
      } else return reject("Unbekannte Aktion.");
      await audit(user, "skill", "skill_" + p.action);
    } else if (path === "/api/model") {
      if (
        !granted(agent) ||
        (p.model !== "auto" &&
          !(await registry.choices(user.id)).includes(p.model))
      )
        return reject("Modell oder Agent nicht freigegeben.", 403);
      await q(
        "INSERT INTO enterprise_preferences VALUES($1,$2,$3) ON CONFLICT(user_id,agent) DO UPDATE SET model=EXCLUDED.model",
        [uid, agent, p.model],
      );
      await audit(user, agent, "model_selected");
    } else return reject("Nicht gefunden", 404);
    return json(res, 200, { ok: true });
  }
  return { info, handle, prefs, skills };
}
