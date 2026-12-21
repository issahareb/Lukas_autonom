// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { keyEnabled } from "./access-policy.mjs";
import { seal, open, writable } from "./plugins.mjs";
const apiBase = (
  process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || "https://api.openai.com/v1"
)
  .trim()
  .replace(/^["']+|["'\s/]+$/g, "");
const supported = ["openai", "anthropic", "google"];
const formats = {
  openai: /^gpt-[0-9][a-z0-9.\-]{0,80}$/,
  anthropic: /^claude-[a-z0-9.\-]{1,90}$/,
  google: /^gemini-[a-z0-9.\-]{1,90}$/,
};
const excluded =
  /audio|image|vision|tts|realtime|embedding|native-audio|transcribe|search|codex|instruct|live-|robotics|computer-use|deep-research/;
export async function discover(provider, key, hosted = false, request = fetch) {
  if (!supported.includes(provider) || !key) throw Error("Missing credentials");
  const endpoint =
    provider === "google"
      ? "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100"
      : provider === "anthropic"
        ? "https://api.anthropic.com/v1/models?limit=100"
        : (hosted ? apiBase : "https://api.openai.com/v1") + "/models";
  const headers =
    provider === "google"
      ? { "x-goog-api-key": key }
      : provider === "anthropic"
        ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
        : { authorization: "Bearer " + key };
  const ids = new Set();
  const url = new URL(endpoint);
  if (url.protocol !== "https:") throw Error("HTTPS required");
  for (let i = 0; i < 5; i++) {
    const response = await request(url.href, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 2048);
      throw Object.assign(Error("Provider unavailable"), { status: response.status, providerDetail: detail });
    }
    const data = await response.json();
    for (const entry of (provider === "google" ? data.models : data.data) ||
      []) {
      if (
        provider === "google" &&
        !entry.supportedGenerationMethods?.includes("generateContent")
      )
        continue;
      const name =
        provider === "google" ? entry.name?.replace(/^models\//, "") : entry.id;
      if (
        typeof name === "string" &&
        formats[provider].test(name) &&
        !excluded.test(name)
      )
        ids.add(provider + ":" + name);
    }
    if (provider === "google" && data.nextPageToken)
      url.searchParams.set("pageToken", data.nextPageToken);
    else if (provider === "anthropic" && data.has_more && data.last_id)
      url.searchParams.set("after_id", data.last_id);
    else break;
  }
  if (!ids.size) throw Object.assign(Error("No compatible models"), { code: "empty_catalog" });
  return [...ids]
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .slice(0, 200);
}
const schema = `
CREATE TABLE IF NOT EXISTS enterprise_model_accounts (
 user_id text REFERENCES enterprise_users ON DELETE CASCADE, provider text NOT NULL,
 secret text, catalog text[] NOT NULL, approved text[] NOT NULL DEFAULT '{}',
 checked timestamptz NOT NULL DEFAULT now(), failed boolean NOT NULL DEFAULT false, PRIMARY KEY(user_id,provider));
CREATE TABLE IF NOT EXISTS enterprise_auto_models(tier text PRIMARY KEY, model text NOT NULL);
CREATE TABLE IF NOT EXISTS enterprise_model_dismissed (model text PRIMARY KEY);
`;
export async function catalogs({
  q,
  transaction,
  models,
  turn,
  audit,
  body,
  json,
  reserve,
  excludedModels = new Set(),
  providerHelp = () => undefined,
}) {
  await q(schema);
  const base = [...models];
  // Old installations copied their first boot list into approved. A seed
  // is not an owner decision. Keep that evidence untouched, but require a
  // completed catalog test before using any additional included model.
  const canDiscover = base.some(id => id.startsWith("openai:")) &&
    Boolean(process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim());
  const eligible = id => canDiscover && typeof id === "string" && id.startsWith("openai:") &&
    formats.openai.test(id.slice(7)) && !excluded.test(id) && !excludedModels.has(id);
  async function bundled() {
    if (!canDiscover) return [...base];
    const { rows } = await q(
      `SELECT m.model FROM enterprise_model_accounts a
       CROSS JOIN LATERAL unnest(a.approved) WITH ORDINALITY AS m(model, n)
       WHERE a.user_id='owner' AND a.provider='included' AND m.model=ANY(a.catalog)
         AND EXISTS (SELECT FROM enterprise_runs r WHERE r.user_id=a.user_id
           AND r.agent='model-test' AND r.channel='catalog' AND r.status='completed'
           AND r.finished_at IS NOT NULL AND r.model=m.model)
       ORDER BY m.n`,
    );
    return [...new Set([...base, ...rows.map(row => row.model).filter(eligible)])];
  }
  async function tiers() {
    const active = await bundled();
    const { rows } = await q("SELECT tier,model FROM enterprise_auto_models");
    return Object.fromEntries(rows.filter(r => active.includes(r.model)).map(r => [r.tier, r.model]));
  }
  async function choices(uid) {
    const own = (
      await q(
        "SELECT m AS model FROM enterprise_model_accounts CROSS JOIN LATERAL unnest(approved) m WHERE user_id=$1 AND provider<>'included' AND m=ANY(catalog)",
        [uid],
      )
    ).rows;
    return [...(await bundled()), ...own.filter(row => keyEnabled(row.model.split(":")[0])).map(row => "own:" + row.model)];
  }
  async function credential(uid, model) {
    if (!model.startsWith("own:")) return;
    const [_, provider] = model.split(":");
    if (!keyEnabled(provider)) throw Error("Provider disabled");
    const r = (
      await q(
        "SELECT secret FROM enterprise_model_accounts WHERE user_id=$1 AND provider=$2 AND $3=ANY(approved)",
        [uid, provider, model.slice(4)],
      )
    ).rows[0];
    if (!r) throw Error("Model unavailable");
    const key = open(r.secret, uid + "/model/" + provider).key;
    if (!key) throw Error("Key unavailable");
    return key;
  }
  async function view(user) {
    const own = user.role === "owner";
    const accounts = (
      await q(
        "SELECT provider,checked,failed,catalog,approved FROM enterprise_model_accounts WHERE user_id=$1",
        [user.id],
      )
    ).rows;
    const pending = own
      ? (
          await q(`SELECT DISTINCT a.provider,m AS model FROM enterprise_model_accounts a JOIN enterprise_users u ON u.id=a.user_id CROSS JOIN LATERAL unnest(a.catalog) m
 WHERE u.active AND u.expires_at>now() AND (a.provider='included' OR NOT (m=ANY(a.approved))) AND NOT EXISTS(SELECT FROM enterprise_model_dismissed d WHERE d.model=a.provider||':'||m) ORDER BY model DESC LIMIT 200`)
        ).rows
      : [];
    const visible = row => row.provider === "included" || keyEnabled(row.provider);
    const active = own ? await bundled() : [];
    const current = accounts.filter(visible).map(row => row.provider !== "included" ? row : {
      ...row,
      catalog: [...new Set([...active, ...row.catalog.filter(eligible)])],
      approved: active,
    });
    return {
      accounts: current,
      pending: pending.filter(row => row.provider === "included"
        ? eligible(row.model) && !active.includes(row.model) : visible(row)),
      tiers: own ? await tiers() : {}, keyProviders: supported.filter(keyEnabled),
    };
  }
  async function refresh(uid, provider, key) {
    const hosted = provider === "included";
    if (hosted ? !canDiscover : !keyEnabled(provider)) throw Error("Provider disabled");
    const saved = key ? seal({ key }, uid + "/model/" + provider) : null;
    if (!key && !hosted) {
      const row = (
        await q(
          "SELECT secret FROM enterprise_model_accounts WHERE user_id=$1 AND provider=$2",
          [uid, provider],
        )
      ).rows[0];
      if (!row) throw Error("Not connected");
      key = open(row.secret, uid + "/model/" + provider).key;
    }
    const list = await discover(
      hosted ? "openai" : provider,
      hosted ? process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() : key,
      hosted,
    );
    if (hosted) console.log("Enterprise catalog PASS", list.length);
    if (saved) {
      await q(
        `INSERT INTO enterprise_model_accounts(user_id,provider,secret,catalog) VALUES($1,$2,$3,$4)
 ON CONFLICT(user_id,provider) DO UPDATE SET secret=excluded.secret,catalog=excluded.catalog,checked=now(),failed=false,
 approved=ARRAY(SELECT m FROM unnest(enterprise_model_accounts.approved) m WHERE m=ANY(excluded.catalog))`,
        [uid, provider, saved, list],
      );
    } else {
      await q(
        "UPDATE enterprise_model_accounts SET catalog=$3,checked=now(),failed=false WHERE user_id=$1 AND provider=$2",
        [uid, provider, list],
      );
    }
  }
  async function scan() {
    await q(
      "DELETE FROM enterprise_model_accounts a USING enterprise_users u WHERE u.id=a.user_id AND a.provider<>'included' AND (NOT u.active OR u.expires_at<=now())",
    );
    const rows = (
      await q(`SELECT a.user_id,a.provider FROM enterprise_model_accounts a JOIN enterprise_users u ON u.id=a.user_id
 WHERE (a.provider='included' OR (u.active AND u.expires_at>now())) AND checked<now()-interval '24 hours' LIMIT 20`)
    ).rows;
    for (const { user_id, provider } of rows) {
      if (provider === "included" ? !canDiscover : !keyEnabled(provider)) continue;
      try {
        await refresh(user_id, provider);
      } catch {
        console.warn("Enterprise catalog refresh unavailable", provider);
        await q(
          "UPDATE enterprise_model_accounts SET failed=true,checked=now() WHERE user_id=$1 AND provider=$2",
          [user_id, provider],
        );
      }
    }
  }
  async function handle(req, res, user) {
    const { provider, action, secret, model, tier } = JSON.parse(
      await body(req, 6000),
    );
    const own = user.role === "owner";
    const fail = (error, status = 422) => json(res, status, { error });
    if (provider === "included" ? !own : !supported.includes(provider) || (!keyEnabled(provider) && action !== "disconnect"))
      return fail("Anbieter nicht freigegeben.", 403);
    if (action === "tier") {
      if (!own || provider !== "included")
        return fail("Freigabe erforderlich.", 403);
      if (!["basic", "medium", "hard"].includes(tier))
        return fail("Unbekannte Aufgabe.");
      if (model === "")
        await q("DELETE FROM enterprise_auto_models WHERE tier=$1", [tier]);
      else if (
        typeof model === "string" &&
        model.startsWith("openai:") &&
        (await bundled()).includes(model)
      ) {
        await q(
          "INSERT INTO enterprise_auto_models VALUES($1,$2) ON CONFLICT(tier) DO UPDATE SET model=excluded.model",
          [tier, model],
        );
      } else return fail("Modell ist nicht freigegeben.");
    } else if (action === "disconnect" && provider !== "included") {
      await transaction(async (c) => {
        await c.query(
          "DELETE FROM enterprise_model_accounts WHERE user_id=$1 AND provider=$2",
          [user.id, provider],
        );
        await c.query(
          "DELETE FROM enterprise_preferences WHERE user_id=$1 AND model LIKE $2",
          [user.id, "own:" + provider + ":%"],
        );
      });
    } else if (action === "connect" || action === "refresh") {
      if (
        action === "connect" &&
        (provider === "included" ||
          !writable ||
          typeof secret !== "string" ||
          !/^\S{16,4096}$/.test(secret))
      )
        return fail("Bitte einen gültigen API-Schlüssel eintragen.");
      try {
        await refresh(
          user.id,
          provider,
          action === "connect" ? secret : undefined,
        );
      } catch (e) {
        return fail(
          providerHelp(e?.providerDetail ? { status: e.status, message: e.providerDetail } : e) ??
          "Modellliste nicht abrufbar. Schlüssel, Projekt und Leserechte prüfen. Eine bestehende Verbindung bleibt erhalten.",
        );
      }
    } else if (action === "approve" || action === "dismiss") {
      if (!own) return fail("Freigabe nur durch die Geschäftsführung.", 403);
      if (
        typeof model !== "string" ||
        (provider === "included" && (!eligible(model) || (await bundled()).includes(model))) ||
        !(
          await q(
            "SELECT FROM enterprise_model_accounts WHERE provider=$1 AND $2=ANY(catalog) AND (provider='included' OR NOT ($2=ANY(approved))) LIMIT 1",
            [provider, model],
          )
        ).rowCount
      )
        return fail("Modell nicht in der aktuellen Liste.");
      if (action === "dismiss") {
        await q(
          "INSERT INTO enterprise_model_dismissed VALUES($1) ON CONFLICT DO NOTHING",
          [provider + ":" + model],
        );
      } else {
        if (provider === "included") {
          // Recheck the catalog and any in-flight probe inside the normal
          // cross-process budget lock. Release it before contacting the model.
          const run = await reserve(user, "model-test", "catalog", {
            model,
            admit: async c => (await c.query(
              `SELECT 1 FROM enterprise_model_accounts a
               JOIN enterprise_users u ON u.id=a.user_id
               WHERE a.user_id=$1 AND a.provider='included' AND $2=ANY(a.catalog)
                 AND u.role='owner' AND u.active AND u.expires_at>now()
                 AND NOT EXISTS (SELECT FROM enterprise_runs r WHERE r.user_id=a.user_id
                    AND r.agent='model-test' AND r.channel='catalog' AND r.model=$2
                    AND ((r.status='running' AND r.created_at>now()-interval '3 minutes')
                      OR (r.status='completed' AND r.finished_at IS NOT NULL AND $2=ANY(a.approved))))`,
              [user.id, model],
            )).rowCount === 1,
          });
          if (!run) return fail("Model test already in progress or catalog changed.", 409);
          try {
            const r = await turn({
              agent: "writer",
              model,
              allowedModels: [model],
              instructions: "Antworte nur mit 17.",
              user: "catalog-probe",
              query: "Was ergibt 9+8? Nur die Zahl.",
              context: "{}",
              tool: "search_knowledge",
              execute: async () => "[]",
            });
            if (
              r.provider + ":" + r.model !== model ||
              !/^17[.]?$/.test(r.answer.trim())
            )
              throw Error();
            await transaction(async c => {
              const affected = await c.query(
                `UPDATE enterprise_model_accounts a SET approved=CASE WHEN $2=ANY(a.approved)
                   THEN a.approved ELSE array_append(a.approved,$2) END
                 FROM enterprise_users u
                 WHERE a.user_id=$1 AND u.id=a.user_id AND a.provider='included'
                   AND $2=ANY(a.catalog) AND u.role='owner' AND u.active AND u.expires_at>now()`,
                [user.id, model],
              );
              const completed = await c.query(
                "UPDATE enterprise_runs SET status='completed',finished_at=now(),usage=$2 WHERE id=$1 AND status='running'",
                [run, r.tokens],
              );
              if (affected.rowCount !== 1 || completed.rowCount !== 1) throw Error("Catalog changed");
            });
          } catch (e) {
            await q(
              "UPDATE enterprise_runs SET status='failed',finished_at=now() WHERE id=$1 AND status='running'",
              [run],
            );
            return fail(providerHelp(e) ?? "Modelltest fehlgeschlagen. Keine Umstellung.");
          }
        } else {
          await q(
            "UPDATE enterprise_model_accounts SET approved=array_append(approved,$2) WHERE provider=$1 AND $2=ANY(catalog) AND NOT ($2=ANY(approved))",
            [provider, model],
          );
        }
      }
    } else return fail("Aktion nicht verfügbar.");
    await audit(user, "models", "model_" + action);
    return json(res, 200, { ok: true });
  }
  await q(
    "INSERT INTO enterprise_model_accounts(user_id,provider,catalog,approved,checked) VALUES('owner','included',$1,'{}','-infinity') ON CONFLICT DO NOTHING",
    [base],
  );
  function schedule() {
    if (
      process.env.ENTERPRISE_QA_CHILD === "true" ||
      !process.env.RAILWAY_DEPLOYMENT_ID ||
      process.env.AI_INTEGRATIONS_OPENAI_API_KEY === "fixture"
    )
      return;
    const check = () =>
      scan().catch(() => console.warn("Model discovery unavailable"));
    check();
    setInterval(check, 3600000).unref();
  }
  return { choices, view, credential, handle, schedule, tiers, bundled };
}
