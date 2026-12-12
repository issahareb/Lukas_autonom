import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";

const env = process.env;
const digest = (value) =>
  createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
const tenant = env.ENTERPRISE_ENTRA_TENANT;
const client = env.ENTERPRISE_ENTRA_CLIENT;
const secret = env.ENTERPRISE_ENTRA_SECRET;
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const sso = !!(tenant || client || secret || env.ENTERPRISE_ENTRA_OWNER);
if (
  sso &&
  (!guid.test(tenant) ||
    !guid.test(client) ||
    !guid.test(env.ENTERPRISE_ENTRA_OWNER) ||
    !secret ||
    !/^https:\/\/[^@/?#]+$/.test(env.ENTERPRISE_URL))
)
  throw Error("Entra configuration incomplete");
const base = "https://login.microsoftonline.com/" + tenant;
const keys = createRemoteJWKSet(new URL(base + "/discovery/v2.0/keys"));
const redirect_uri = env.ENTERPRISE_URL + "/oidc/callback";

export function sessionCookie(token) {
  return (
    "__Host-lukas=" +
    token +
    "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200"
  );
}
export async function begin(q, res) {
  const verifier = random(),
    state = random();
  await q("DELETE FROM enterprise_login WHERE expires<=now()");
  await q(
    "INSERT INTO enterprise_login VALUES($1,now()+interval '5 minutes')",
    [digest(verifier + state)],
  );
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri,
    response_type: "code",
    scope: "openid profile",
    state,
    nonce: digest(state + verifier),
    code_challenge: digest(verifier),
    code_challenge_method: "S256",
  });
  res.writeHead(302, {
    location: base + "/oauth2/v2.0/authorize?" + params,
    "set-cookie":
      "__Host-flow=" +
      verifier +
      "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300",
    "cache-control": "no-store",
  });
  res.end();
}
export async function complete(q, req, res, hash) {
  const params = new URL(req.url, env.ENTERPRISE_URL).searchParams;
  const verifier = req.headers.cookie?.match(
    /(?:^|; )__Host-flow=([A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
  const state = params.get("state"),
    code = params.get("code");
  if (
    !verifier ||
    !state ||
    !code ||
    !(
      await q("DELETE FROM enterprise_login WHERE state=$1 AND expires>now()", [
        digest(verifier + state),
      ])
    ).rowCount
  )
    throw Error("Invalid flow");
  const r = await fetch(base + "/oauth2/v2.0/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: client,
      client_secret: secret,
      grant_type: "authorization_code",
      code,
      redirect_uri,
      code_verifier: verifier,
    }),
  });
  if (!r.ok) throw Error("Entra unavailable");
  const { payload } = await jwtVerify((await r.json()).id_token, keys, {
    algorithms: ["RS256"],
    issuer: base + "/v2.0",
    audience: client,
    requiredClaims: ["exp", "iat", "sub", "nonce", "oid", "tid"],
  });
  if (
    payload.nonce !== digest(state + verifier) ||
    payload.tid !== tenant ||
    !guid.test(payload.oid)
  )
    throw Error("Wrong identity");
  const token = random();
  const result = await q(
    `INSERT INTO enterprise_sessions(digest,user_id,expires,identity_source)
  SELECT $1,id,now()+interval '12 hours','entra' FROM enterprise_users
  WHERE entra_id=$2 AND active AND expires_at>now() RETURNING user_id`,
    [hash(token), payload.oid],
  );
  if (!result.rowCount) throw Error("Not assigned");
  res.writeHead(303, {
    "set-cookie": sessionCookie(token),
    location: "/",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  });
  res.end();
}
