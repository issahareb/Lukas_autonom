// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from "node:crypto";
import {
  googleUrl,
  exchange,
  session,
  readGoogle,
} from "./dist/google-provider.mjs";
import { pluginEnabled } from "./access-policy.mjs";
import { beforeRequest } from "./connector-contract.mjs";
import { cookieToken } from "./identity.mjs";
import { seal, open, writable } from "./plugins.mjs";

// A dedicated database per organization. No fallback to Personal, shared
// mailboxes, agent credentials or an operator account.
export const googleSchema = `
CREATE TABLE IF NOT EXISTS enterprise_google_accounts (
 user_id text NOT NULL REFERENCES enterprise_users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('gmail','drive')),
 revision text NOT NULL, secret text, proof text UNIQUE, login text,
 verifier text, deadline timestamptz, policy bigint,
 PRIMARY KEY (user_id,kind)
)`;
const scopes = { gmail: "mail", drive: "knowledge" };
const random = () => randomBytes(32).toString("base64url");
const digest = (value) =>
  createHash("sha256").update(value).digest("base64url");
const browserName = "__Host-lukas-google";
const resultName = "__Host-lukas-return";
const cookie = (key, value) =>
  key +
  "=" +
  value +
  "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
  (value ? 600 : 0);
const valid = (value) => typeof value === "string" && /^[\w-]{43}$/.test(value);
const requireTrue = (value) => {
  if (!value) throw Error("Unavailable");
};

export function googleMarketplace({ q, demo, sso, json, body, tokenAuth }) {
  const site = process.env.ENTERPRISE_URL;
  const client = process.env.GOOGLE_CLIENT_ID?.trim();
  // Bind both stages of consent and later reads to this installation.
  // Personal dashboard registrations are never available to Enterprise.
  const google = { clientId: client, clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() };
  const configured =
    !demo &&
    writable &&
    client &&
    google.clientSecret &&
    site &&
    URL.canParse(site) &&
    new URL(site).protocol === "https:" &&
    new URL(site).origin === site;
  const enabled = (user, kind) =>
    !!configured &&
    Object.hasOwn(scopes, kind) &&
    pluginEnabled(kind) &&
    user.active &&
    user.agents.includes(scopes[kind]);
  const context = (user, kind, revision, purpose) =>
    JSON.stringify([
      "google-v1",
      site,
      client,
      sso ? process.env.ENTERPRISE_ENTRA_TENANT : "key",
      user.id,
      sso ? user.entraId : null,
      kind,
      revision,
      purpose,
    ]);
  const resultScope = JSON.stringify(["google-return", site, client]);
  const binding = (req) => {
    const key = sso ? cookieToken(req) : req.headers.authorization;
    requireTrue(key);
    return digest("google-login/" + key);
  };
  async function view(user) {
    if (demo) return {};
    const rows = (
      await q(
        "SELECT kind,revision FROM enterprise_google_accounts WHERE user_id=$1 AND secret IS NOT NULL",
        [user.id],
      )
    ).rows;
    const result = {};
    for (const kind of Object.keys(scopes)) {
      const row = rows.find((r) => r.kind === kind);
      if (row || (pluginEnabled(kind) && user.agents.includes(scopes[kind])))
        result[kind] = {
          ready: enabled(user, kind),
          revision: row?.revision ?? null,
        };
    }
    return result;
  }

  // The redirect cannot rely on a Strict SSO cookie or a Bearer header.
  // Leave the code in a short-lived sealed HttpOnly cookie. Only an authenticated
  // same-origin POST from the original login may consume it.
  async function callback(req, res) {
    let value = "";
    try {
      requireTrue(configured);
      const params = new URL(req.url, site).searchParams;
      const browser = cookieToken(req, browserName);
      const state = params.get("state"),
        code = params.get("code");
      requireTrue(
        browser &&
          valid(state) &&
          params.getAll("state").length === 1 &&
          params.getAll("code").length === 1 &&
          !params.has("error") &&
          /^[!-~]{1,2048}$/.test(code ?? ""),
      );
      const proof = digest(state + ":" + browser);
      const row = (
        await q(
          "SELECT kind FROM enterprise_google_accounts WHERE proof=$1 AND deadline>now()",
          [proof],
        )
      ).rows[0];
      requireTrue(row && pluginEnabled(row.kind));
      value = seal({ proof, code, kind: row.kind }, resultScope);
      requireTrue(value.length < 3800);
    } catch {
      value = "";
    }
    res.writeHead(303, {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "set-cookie": [cookie(browserName, ""), cookie(resultName, value)],
      location: value ? "/#google-return" : "/#google-error",
    });
    res.end();
  }
  async function handle(req, res, user) {
    try {
      requireTrue(
        !demo &&
          req.method === "POST" &&
          req.headers["x-lukas-request"] === "1",
      );
      const data = JSON.parse(await body(req, 512));
      const { action, revision } = data;
      let { kind } = data;
      const expected =
        action === "finish"
          ? "action"
          : action === "connect"
            ? "action,kind"
            : "action,kind,revision";
      requireTrue(Object.keys(data).sort().join() === expected);
      let returned;
      if (action === "finish") {
        const raw = (req.headers.cookie ?? "")
          .split(/;\s*/)
          .find((x) => x.startsWith(resultName + "="));
        res.setHeader("set-cookie", cookie(resultName, ""));
        requireTrue(configured && raw);
        returned = open(raw.slice(resultName.length + 1), resultScope);
        kind = returned.kind;
      }
      requireTrue(typeof kind === "string" && Object.hasOwn(scopes, kind));
      const uid = user.id,
        agent = scopes[kind];
      if (action === "disconnect") {
        requireTrue(valid(revision));
        // Even a disabled connector can be removed by its own authenticated user.
        const removed = await q(
          "DELETE FROM enterprise_google_accounts WHERE user_id=$1 AND kind=$2 AND revision=$3 RETURNING kind",
          [uid, kind, revision],
        );
        requireTrue(removed.rows.length === 1);
        return json(res, 200, { ok: true });
      }
      requireTrue(enabled(user, kind));
      const login = binding(req);
      const live = async () => {
        const current = await tokenAuth(req, false);
        return (
          !!current &&
          current.id === uid &&
          current.entraId === user.entraId &&
          enabled(current, kind)
        );
      };
      if (action === "connect") {
        const state = random(),
          browser = random(),
          verifier = random(),
          rev = random();
        const url = googleUrl(kind, state, digest(verifier), google, site);
        await q(
          "DELETE FROM enterprise_google_accounts WHERE user_id=$1 AND deadline<=now() AND secret IS NULL",
          [uid],
        );
        const saved = await q(
          `INSERT INTO enterprise_google_accounts(user_id,kind,revision,proof,login,verifier,deadline,policy)
          SELECT u.id,$2,$3,$4,$5,$6,now()+interval '10 minutes',p.version
          FROM enterprise_users u CROSS JOIN enterprise_policy p WHERE u.id=$1 AND u.active
          AND u.expires_at>now() AND $7=ANY(u.agents) AND p.id=1
          ON CONFLICT(user_id,kind) DO UPDATE SET revision=EXCLUDED.revision,proof=EXCLUDED.proof,
          login=EXCLUDED.login,verifier=EXCLUDED.verifier,deadline=EXCLUDED.deadline,policy=EXCLUDED.policy
          WHERE enterprise_google_accounts.secret IS NULL RETURNING kind`,
          [
            uid,
            kind,
            rev,
            digest(state + ":" + browser),
            login,
            seal(verifier, context(user, kind, rev, "pkce")),
            agent,
          ],
        );
        requireTrue(saved.rows.length === 1);
        res.setHeader("set-cookie", [
          cookie(browserName, browser),
          cookie(resultName, ""),
        ]);
        return json(res, 200, { url });
      }
      if (action === "finish") {
        const row = (
          await q(
            `UPDATE enterprise_google_accounts a SET proof=NULL,login=NULL
          FROM enterprise_policy p WHERE a.user_id=$1 AND a.kind=$2 AND a.proof=$3 AND a.login=$4
          AND a.secret IS NULL AND a.deadline>now() AND p.id=1 AND p.version=a.policy
          RETURNING a.revision,a.verifier`,
            [uid, kind, returned.proof, login],
          )
        ).rows[0];
        requireTrue(row);
        const verifier = open(
          row.verifier,
          context(user, kind, row.revision, "pkce"),
        );
        await beforeRequest(kind, live);
        const refresh = await exchange(kind, returned.code, verifier, google, site);
        requireTrue(await live());
        const saved = await q(
          `UPDATE enterprise_google_accounts a SET secret=$4, verifier=NULL,deadline=NULL,policy=NULL
          FROM enterprise_users u CROSS JOIN enterprise_policy p
          WHERE a.user_id=$1 AND a.kind=$2 AND a.revision=$3 AND a.secret IS NULL
          AND a.deadline>now() AND u.id=a.user_id AND u.active AND u.expires_at>now()
          AND $5=ANY(u.agents) AND p.id=1 AND p.version=a.policy RETURNING a.kind`,
          [
            uid,
            kind,
            row.revision,
            seal(refresh, context(user, kind, row.revision, "refresh")),
            agent,
          ],
        );
        requireTrue(saved.rows.length === 1);
        return json(res, 200, { ok: true });
      }
      requireTrue(action === "read" && valid(revision));
      const row = (
        await q(
          "SELECT secret FROM enterprise_google_accounts WHERE user_id=$1 AND kind=$2 AND revision=$3",
          [uid, kind, revision],
        )
      ).rows[0];
      requireTrue(row?.secret);
      const key = open(row.secret, context(user, kind, revision, "refresh"));
      const check = () =>
        beforeRequest(
          kind,
          async () =>
            (await live()) &&
            (
              await q(
                "SELECT 1 FROM enterprise_google_accounts WHERE user_id=$1 AND kind=$2 AND revision=$3 AND secret IS NOT NULL",
                [uid, kind, revision],
              )
            ).rows.length === 1,
        );
      await check();
      const access = await session(
        { id: kind, key, account: "", clientId: client },
        { google },
        false,
      );
      const items = await readGoogle(access, check);
      await check();
      // No deep links to a browser's default Google account. No chat or model input.
      return json(res, 200, {
        items: items.map(({ title, subtitle }) => ({ title, subtitle })),
      });
    } catch {
      return json(res, 409, { error: "google_unavailable" });
    }
  }
  return { view, callback, handle };
}
