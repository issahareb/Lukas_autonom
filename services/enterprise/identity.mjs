// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Anmeldung über Microsoft Entra ID (OpenID Connect, Authorization Code mit
 * PKCE). Übernommen aus feature/enterprise-maintenance und an das Schema in
 * main angepasst.
 *
 * Ist SSO konfiguriert, gibt es keine Schlüsselanmeldung mehr: Sitzungen
 * entstehen nur über Entra und liegen als Hash in enterprise_sessions. Ein
 * Konto gilt nur, wenn seine Entra-Objekt-ID (oid) einem aktiven, nicht
 * abgelaufenen Konto zugeordnet ist; der Mandant (tid) muss passen.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";

const digest = (value) =>
  createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
export const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Liest die Konfiguration. Halbe Konfiguration ist ein Startfehler. */
export function entraConfig(env = process.env) {
  const tenant = env.ENTERPRISE_ENTRA_TENANT;
  const client = env.ENTERPRISE_ENTRA_CLIENT;
  const secret = env.ENTERPRISE_ENTRA_SECRET;
  const owner = env.ENTERPRISE_ENTRA_OWNER;
  const url = env.ENTERPRISE_URL;
  if (!(tenant || client || secret || owner)) return null;
  if (
    !guid.test(tenant ?? "") ||
    !guid.test(client ?? "") ||
    !guid.test(owner ?? "") ||
    !secret ||
    !/^https:\/\/[^@/?#]+$/.test(url ?? "")
  )
    throw Error(
      "Entra configuration incomplete: ENTERPRISE_ENTRA_TENANT, _CLIENT, _OWNER (GUIDs), _SECRET and ENTERPRISE_URL (https origin) are required",
    );
  return {
    tenant: tenant.toLowerCase(),
    client,
    secret,
    owner: owner.toLowerCase(),
    url,
    base: "https://login.microsoftonline.com/" + tenant,
    redirect: url + "/oidc/callback",
  };
}

export const schema = `
CREATE TABLE IF NOT EXISTS enterprise_login (state text PRIMARY KEY, expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS enterprise_sessions (
  digest text PRIMARY KEY,
  user_id text NOT NULL REFERENCES enterprise_users(id) ON DELETE CASCADE,
  expires timestamptz NOT NULL,
  identity_source text NOT NULL DEFAULT 'entra',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS enterprise_sessions_user ON enterprise_sessions(user_id);
ALTER TABLE enterprise_users ADD COLUMN IF NOT EXISTS entra_id text;
CREATE UNIQUE INDEX IF NOT EXISTS enterprise_users_entra ON enterprise_users(lower(entra_id)) WHERE entra_id IS NOT NULL;
`;

export const sessionCookie = (token) =>
  "__Host-lukas=" +
  token +
  "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200";
export const clearSessionCookie = () =>
  "__Host-lukas=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";

export function cookieToken(req, name = "__Host-lukas") {
  const m = (req.headers.cookie ?? "").match(
    new RegExp("(?:^|; )" + name + "=([^;]*)"),
  );
  return m && TOKEN.test(m[1]) ? m[1] : null;
}

/**
 * @param cfg   Ergebnis von entraConfig
 * @param q     (sql, args) => Promise<{rows,rowCount}>
 * @param hash  derselbe Hash, mit dem der Server Schlüssel speichert
 * @param deps  für Tests: fetch und keys austauschbar
 */
export function createEntra(cfg, q, hash, deps = {}) {
  const fetcher = deps.fetch ?? fetch;
  const keys =
    deps.keys ?? createRemoteJWKSet(new URL(cfg.base + "/discovery/v2.0/keys"));

  async function begin(res) {
    const verifier = random(),
      state = random();
    await q("DELETE FROM enterprise_login WHERE expires<=now()");
    await q(
      "INSERT INTO enterprise_login VALUES($1,now()+interval '5 minutes')",
      [digest(verifier + state)],
    );
    const params = new URLSearchParams({
      client_id: cfg.client,
      redirect_uri: cfg.redirect,
      response_type: "code",
      response_mode: "query",
      scope: "openid profile",
      state,
      nonce: digest(state + verifier),
      code_challenge: digest(verifier),
      code_challenge_method: "S256",
    });
    res.writeHead(302, {
      location: cfg.base + "/oauth2/v2.0/authorize?" + params,
      // Lax, weil der Rückweg von Microsoft eine Top-Level-Navigation ist.
      "set-cookie":
        "__Host-flow=" +
        verifier +
        "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300",
      "cache-control": "no-store",
    });
    res.end();
  }

  /** Liefert die user_id der neuen Sitzung und setzt das Cookie; wirft bei jedem Fehler. */
  async function complete(req, res) {
    const params = new URL(req.url, cfg.url).searchParams;
    const verifier = cookieToken(req, "__Host-flow");
    const state = params.get("state"),
      code = params.get("code");
    if (!verifier || !state || !code || code.length > 4096)
      throw Error("Invalid flow");
    // Der Zustand ist einmalig: gelöscht wird er vor dem Tausch.
    const used = await q(
      "DELETE FROM enterprise_login WHERE state=$1 AND expires>now()",
      [digest(verifier + state)],
    );
    if (!used.rowCount) throw Error("Invalid flow");
    const r = await fetcher(cfg.base + "/oauth2/v2.0/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.client,
        client_secret: cfg.secret,
        grant_type: "authorization_code",
        code,
        redirect_uri: cfg.redirect,
        code_verifier: verifier,
      }),
    });
    if (!r.ok) throw Error("Entra unavailable");
    const { payload } = await jwtVerify((await r.json()).id_token, keys, {
      algorithms: ["RS256"],
      issuer: cfg.base + "/v2.0",
      audience: cfg.client,
      requiredClaims: ["exp", "iat", "sub", "nonce", "oid", "tid"],
    });
    if (
      payload.nonce !== digest(state + verifier) ||
      String(payload.tid).toLowerCase() !== cfg.tenant ||
      !guid.test(String(payload.oid))
    )
      throw Error("Wrong identity");
    const token = random();
    const result = await q(
      `INSERT INTO enterprise_sessions(digest,user_id,expires,identity_source)
       SELECT $1,id,now()+interval '12 hours','entra' FROM enterprise_users
       WHERE lower(entra_id)=lower($2) AND active AND expires_at>now() RETURNING user_id`,
      [hash(token), payload.oid],
    );
    if (!result.rowCount) throw Error("Not assigned");
    await q("DELETE FROM enterprise_sessions WHERE expires<=now()");
    res.writeHead(303, {
      "set-cookie": [
        sessionCookie(token),
        "__Host-flow=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
      ],
      location: "/",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    });
    res.end();
    return result.rows[0].user_id;
  }

  /** Sitzung aus dem Cookie; null ohne gültige Sitzung. */
  async function session(req) {
    const token = cookieToken(req);
    if (!token) return null;
    const { rows } = await q(
      `SELECT u.* FROM enterprise_users u JOIN enterprise_sessions s ON s.user_id=u.id
       WHERE s.digest=$1 AND s.identity_source='entra' AND s.expires>now() AND u.active AND u.expires_at>now()`,
      [hash(token)],
    );
    return rows[0] ?? null;
  }

  async function end(req, res) {
    const token = cookieToken(req);
    if (token)
      await q("DELETE FROM enterprise_sessions WHERE digest=$1", [hash(token)]);
    res.setHeader("set-cookie", clearSessionCookie());
  }

  return { begin, complete, session, end };
}
