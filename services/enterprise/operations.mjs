// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { allowed } from "./sources.mjs";
import { teams, activity, replyTeams } from "./teams.mjs";
export const setup = `
CREATE TABLE IF NOT EXISTS enterprise_flows (
 user_id text REFERENCES enterprise_users(id) ON DELETE CASCADE,
 name text NOT NULL, members text[] NOT NULL, PRIMARY KEY(user_id,name));
CREATE TABLE IF NOT EXISTS enterprise_releases (
 revision text PRIMARY KEY, passed_at timestamptz NOT NULL DEFAULT now());
`;
export function operations({
  worker,
  q,
  transaction,
  dispatch,
  plugins,
  models,
  reserve,
  audit,
  turn,
  json,
  body,
  getUser,
  hash,
  stop,
}) {
  const approvals = new Map();
  async function report(user) {
    const { rows } = await q(
      `SELECT agent,model,count(*)::int AS runs,
count(*) FILTER(WHERE status='failed')::int AS errors,
sum(coalesce((usage->>'rein')::int,0)+coalesce((usage->>'raus')::int,0)) AS tokens,
count(usage)::int AS measured FROM enterprise_runs WHERE user_id=$1 AND created_at>=now()-interval '24 hours' GROUP BY agent,model`,
      [user.id],
    );
    const links = await plugins.view(user);
    return {
      runtime: "Online",
      postgres: "Verbunden",
      models,
      teams: teams ? "Konfiguriert" : "Nicht eingerichtet",
      connections: Object.fromEntries(
        Object.entries(links).map(([k, v]) => [
          k,
          v.verified
            ? "Geprüft"
            : v.configured
              ? "Konfiguriert"
              : "Nicht eingerichtet",
        ]),
      ),
      release: (process.env.RAILWAY_GIT_COMMIT_SHA || "lokal").slice(0, 8),
      usage24h: rows,
      restart: user.role === "owner" && !!process.send,
    };
  }
  async function handle(path, req, res, user) {
    const fail = (msg, code = 422) => json(res, code, { error: msg });
    if (path === "/api/operations" && req.method === "GET") {
      const flows = (
        await q(
          "SELECT name,members FROM enterprise_flows WHERE user_id=$1 ORDER BY name",
          [user.id],
        )
      ).rows;
      return json(res, 200, {
        system: await report(user),
        latest: await worker.status(user, null),
        flows: flows.filter((f) => f.members.every((a) => allowed(user, a))),
      });
    }
    if (req.method !== "POST") return fail("Unzulässige Methode", 405);
    const p = JSON.parse(await body(req, 12000));
    if (path === "/api/flows") {
      if (p.action === "status") {
        const r = await worker.status(user, p.id);
        return r ? json(res, 200, r) : fail("Ablauf nicht gefunden", 404);
      }
      const name = typeof p.name === "string" ? p.name.trim() : "";
      if (!name || name.length > 60)
        return fail("Bitte einen Namen mit bis zu 60 Zeichen wählen.");
      if (p.action === "delete") {
        await q("DELETE FROM enterprise_flows WHERE user_id=$1 AND name=$2", [
          user.id,
          name,
        ]);
        return json(res, 200, { ok: true });
      }
      if (p.action === "save") {
        const a = p.members;
        if (
          !Array.isArray(a) ||
          a.length < 2 ||
          a.length > 4 ||
          new Set(a).size !== a.length ||
          !a.every((x) => typeof x === "string" && allowed(user, x))
        )
          return fail("Zwei bis vier freigegebene Agenten wählen.");
        const ok = await transaction(async (c) => {
          await c.query(
            "SELECT id FROM enterprise_users WHERE id=$1 FOR UPDATE",
            [user.id],
          );
          if (
            (
              await c.query(
                "SELECT count(*)::int n FROM enterprise_flows WHERE user_id=$1 AND name<>$2",
                [user.id, name],
              )
            ).rows[0].n >= 20
          )
            return false;
          await c.query(
            "INSERT INTO enterprise_flows VALUES($1,$2,$3) ON CONFLICT(user_id,name) DO UPDATE SET members=excluded.members",
            [user.id, name, a],
          );
          return true;
        });
        if (!ok) return fail("Maximal 20 Abläufe.");
        return json(res, 200, { ok: true });
      }
      if (p.action === "run") {
        const f = (
          await q(
            "SELECT members FROM enterprise_flows WHERE user_id=$1 AND name=$2",
            [user.id, name],
          )
        ).rows[0];
        if (!f) return fail("Ablauf nicht gefunden", 404);
        const r = await worker.start(user, f.members, p.query);
        return json(res, r.error ? 422 : 202, r);
      }
    }
    if (path === "/api/diagnose") {
      if (
        typeof p.query !== "string" ||
        !p.query.trim() ||
        p.query.length > 1200
      )
        return fail("Bitte eine kurze Systemfrage stellen.");
      const data = await report(user);
      const id = await reserve(user, "system", "maintenance");
      try {
        const r = await turn({
          agent: "analyst",
          query: p.query,
          model: "auto",
          user: hash(user.id).slice(0, 24),
          allowedModels: models,
          instructions:
            "Du bist L.U.K.A.S. System Administrator. Antworte kurz auf Deutsch. Nur Leserechte. Erkläre den eigenen Status, begründe mit Messwerten, nenne einen nächsten Schritt. Keine fremden Daten, Aktionen, Sicherungen oder Verbindungen behaupten. Verbrauch nur für dieses Konto in 24 Stunden, ohne Vergleichszeitraum. Fehlende Messungen sind unbekannt. Modelle im Chat wählen, Verbindungen unter Plugins prüfen, Skills unter Skills einrichten. Teams benötigt den Azure Bot und eine Benutzerzuordnung. Updates sind über Git und den Hostinganbieter freizugeben.",
          context: JSON.stringify(data),
          tool: "search_knowledge",
          execute: async () => JSON.stringify(data),
        });
        if (!(await getUser(user.id))) throw Error();
        await q(
          "UPDATE enterprise_runs SET status='completed',finished_at=now(),model=$2,usage=$3 WHERE id=$1",
          [id, r.provider + ":" + r.model, JSON.stringify(r.tokens)],
        );
        return json(res, 200, { answer: r.answer, model: r.model });
      } catch {
        await q(
          "UPDATE enterprise_runs SET status='failed',finished_at=now() WHERE id=$1",
          [id],
        );
        return fail("Systemdiagnose nicht verfügbar.", 503);
      }
    }
    if (path === "/api/restart") {
      if (user.role !== "owner" || !process.send)
        return fail(
          "Nur die Geschäftsführung kann den Dienst neu starten.",
          403,
        );
      const key = hash(req.headers.authorization);
      if (p.preview === true) {
        const nonce = randomUUID();
        approvals.set(key, { nonce, until: Date.now() + 60000 });
        return json(res, 200, { nonce });
      }
      const approval = approvals.get(key);
      approvals.delete(key);
      if (
        !approval ||
        approval.nonce !== p.nonce ||
        approval.until < Date.now()
      )
        return fail("Freigabe abgelaufen.", 403);
      if (
        (
          await q(
            "SELECT 1 FROM enterprise_runs WHERE status='running' AND created_at>now()-interval '5 minutes' UNION ALL SELECT 1 FROM enterprise_flow_jobs WHERE state IN ('pending','busy') LIMIT 1",
          )
        ).rowCount
      )
        return fail("Aufträge laufen noch.", 409);
      await audit(user, "system", "restart_approved");
      res.once("finish", stop);
      return json(res, 202, { ok: true });
    }
    return fail("Unbekannte Aktion");
  }
  async function bot(req, res) {
    if (!teams) return json(res, 503, { error: "Teams nicht eingerichtet" });
    let item;
    try {
      item = await activity(req, JSON.parse(await body(req, 50000)));
    } catch {
      return json(res, 401, { error: "Teams-Anmeldung ungültig" });
    }
    const mapping = JSON.parse(process.env.ENTERPRISE_TEAMS_USERS);
    const uid = Object.hasOwn(mapping, item.oid) ? mapping[item.oid] : null;
    const user = uid && (await getUser(uid));
    if (!user || !allowed(user, item.agent))
      return json(res, 403, { error: "Nicht freigegeben" });
    if (
      (
        await q(
          "INSERT INTO enterprise_slack_receipts(signature) VALUES($1) ON CONFLICT DO NOTHING",
          [hash(item.receipt)],
        )
      ).rowCount
    ) {
      void (async () => {
        const r = await dispatch(user, item.agent, item.query, "auto", "teams");
        if (allowed(await getUser(uid), item.agent)) {
          const response = await replyTeams(
            item.url,
            (r.answer || r.error).slice(0, 8000),
          );
          if (!response.ok) throw Error();
        }
      })().catch(() => console.warn("Teams delivery failed"));
    }
    return json(res, 200, { ok: true });
  }
  return { handle, bot };
}
