// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Microsoft is replaced by a local key and a replica token endpoint; everything else (State, PKCE,
 * Nonce, Client, Assignment, Session) is the real code.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { entraConfig, createEntra, schema } from "./identity.mjs";

const url = process.env.DATABASE_URL || process.env.ADMIN_DATABASE_URL;
if (!url) throw Error("DATABASE_URL or ADMIN_DATABASE_URL required");
const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const OWNER = "99999999-8888-7777-6666-555555555555";
const STAFF = "12345678-1234-1234-1234-123456789abc";

// Configuration: all or nothing.
assert.equal(entraConfig({}), null);
assert.throws(() => entraConfig({ ENTERPRISE_ENTRA_TENANT: TENANT }), /incomplete/);
assert.throws(
  () => entraConfig({ ENTERPRISE_ENTRA_TENANT: TENANT, ENTERPRISE_ENTRA_CLIENT: CLIENT, ENTERPRISE_ENTRA_OWNER: OWNER, ENTERPRISE_ENTRA_SECRET: "s", ENTERPRISE_URL: "http://x.example" }),
  /incomplete/, "nur https",
);
const cfg = entraConfig({
  ENTERPRISE_ENTRA_TENANT: TENANT, ENTERPRISE_ENTRA_CLIENT: CLIENT, ENTERPRISE_ENTRA_OWNER: OWNER,
  ENTERPRISE_ENTRA_SECRET: "geheim", ENTERPRISE_URL: "https://lukas.example",
});
assert.equal(cfg.redirect, "https://lukas.example/oidc/callback");

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
const keys = createLocalJWKSet({ keys: [jwk] });
const fremd = await generateKeyPair("RS256");

let next = null; // (body) => claims | Response
const fetcher = async (target, init) => {
  assert.equal(target, cfg.base + "/oauth2/v2.0/token");
  const form = new URLSearchParams(init.body);
  assert.equal(form.get("client_secret"), "geheim");
  assert.equal(form.get("grant_type"), "authorization_code");
  const claims = next(form);
  if (claims instanceof Response) return claims;
  const key = claims.__key ?? privateKey;
  delete claims.__key;
  const id_token = await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuedAt().setExpirationTime("5m").setSubject("sub-1")
    .setIssuer(claims.iss ?? cfg.base + "/v2.0").setAudience(claims.aud ?? CLIENT)
    .sign(key);
  return new Response(JSON.stringify({ id_token }), { status: 200 });
};

const ns = "entra_" + process.pid;
const pool = new pg.Pool({ connectionString: url, max: 2, options: `-c search_path=${ns}` });
const q = (sql, args) => pool.query(sql, args);
const hash = (x) => crypto.createHash("sha256").update(x).digest("hex");
const digest = (v) => crypto.createHash("sha256").update(v).digest("base64url");

function fakeRes() {
  const r = { headers: {}, status: 0, ended: false, headersSent: false };
  r.writeHead = (s, h) => { r.status = s; Object.assign(r.headers, h); r.headersSent = true; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = () => { r.ended = true; };
  return r;
}
const cookieOf = (setCookie, name) => {
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const c of list) { const m = c.match(new RegExp("^" + name + "=([^;]*)")); if (m) return m[1]; }
  return null;
};

const admin = new pg.Client({ connectionString: url });
await admin.connect();
let ok = 0;
const check = async (name, fn) => { await fn(); ok++; console.log("  ok  ", name); };
try {
  await admin.query(`CREATE SCHEMA ${ns}`);
  await q(`CREATE TABLE enterprise_users (id text PRIMARY KEY, name text NOT NULL, role text NOT NULL, token_hash text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT true, agents text[] NOT NULL, slack_id text, expires_at timestamptz NOT NULL)`);
  await q(schema);
  await q(schema); // wiederholbar
  await q(`INSERT INTO enterprise_users VALUES ('owner','GF','owner','x1',true,'{}',NULL,now()+interval '1 day'),('m1','M','employee','x2',true,'{}',NULL,now()+interval '1 day'),('alt','A','employee','x3',true,'{}',NULL,now()-interval '1 minute')`);
  await q(`UPDATE enterprise_users SET entra_id=$1 WHERE id='owner'`, [OWNER]);
  await q(`UPDATE enterprise_users SET entra_id=$1 WHERE id='m1'`, [STAFF.toUpperCase()]);
  const entra = createEntra(cfg, q, hash, { fetch: fetcher, keys });

  // One pass: start -> Microsoft -> complete. Delivers answer and cookie.
  async function flow(claims, { tamperState = false, replay = null } = {}) {
    const a = fakeRes();
    await entra.begin(a);
    assert.equal(a.status, 302);
    const loc = new URL(a.headers.location);
    assert.equal(loc.origin + loc.pathname, cfg.base + "/oauth2/v2.0/authorize");
    assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
    assert.equal(loc.searchParams.get("redirect_uri"), cfg.redirect);
    const verifier = cookieOf(a.headers["set-cookie"], "__Host-flow");
    assert.equal(loc.searchParams.get("code_challenge"), digest(verifier));
    const state = loc.searchParams.get("state"), nonce = loc.searchParams.get("nonce");
    next = (form) => {
      assert.equal(form.get("code_verifier"), verifier);
      return typeof claims === "function" ? claims(nonce) : { nonce, tid: TENANT, oid: OWNER, ...claims };
    };
    const req = {
      url: `/oidc/callback?code=abc&state=${tamperState ? state + "x" : state}`,
      headers: { cookie: "__Host-flow=" + verifier },
    };
    const b = fakeRes();
    let err = null, uid = null;
    try { uid = await entra.complete(req, b); } catch (e) { err = e; }
    if (replay) { replay.req = req; }
    return { b, err, uid, req };
  }

  await check("Registration of the management sets up a meeting", async () => {
    const { b, err, uid } = await flow({});
    assert.equal(err, null);
    assert.equal(uid, "owner");
    assert.equal(b.status, 303);
    const token = cookieOf(b.headers["set-cookie"], "__Host-lukas");
    assert.match(b.headers["set-cookie"][0], /Secure; HttpOnly; SameSite=Strict/);
    const user = await entra.session({ headers: { cookie: "a=b; __Host-lukas=" + token } });
    assert.equal(user.id, "owner");
    const stored = (await q("SELECT digest FROM enterprise_sessions")).rows.map((r) => r.digest);
    assert.ok(!stored.includes(token), "nur der Hash wird gespeichert");
  });
  await check("Object ID independent of upper case/case", async () => {
    const { err, uid } = await flow({ oid: STAFF });
    assert.equal(err, null); assert.equal(uid, "m1");
  });
  await check("The condition is unique (repetition rejected)", async () => {
    const first = await flow({});
    assert.equal(first.err, null);
    const again = fakeRes();
    await assert.rejects(entra.complete(first.req, again), /Invalid flow/);
  });
  await check("incorrect state rejected", async () => {
    const { err } = await flow({}, { tamperState: true });
    assert.match(err.message, /Invalid flow/);
  });
  await check("Missing flow cookie rejected", async () => {
    await assert.rejects(entra.complete({ url: "/oidc/callback?code=a&state=b", headers: {} }, fakeRes()), /Invalid flow/);
  });
  await check("The wrong nonce rejected", async () => {
    const { err } = await flow(() => ({ nonce: "anders", tid: TENANT, oid: OWNER }));
    assert.match(err.message, /Wrong identity/);
  });
  await check("fremder Mandant abgelehnt", async () => {
    const { err } = await flow({ tid: "00000000-0000-0000-0000-000000000000" });
    assert.match(err.message, /Wrong identity/);
  });
  await check("False signature rejected", async () => {
    const { err } = await flow({ __key: fremd.privateKey });
    assert.ok(err, "muss scheitern");
  });
  await check("wrong target group rejected", async () => {
    const { err } = await flow({ aud: "anderer-client" });
    assert.ok(err);
  });
  await check("Unallocated account rejected", async () => {
    const { err } = await flow({ oid: "abcdefab-cdef-abcd-efab-cdefabcdefab" });
    assert.match(err.message, /Not assigned/);
  });
  await check("Expired account rejected", async () => {
    await q(`UPDATE enterprise_users SET entra_id='0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a' WHERE id='alt'`);
    const { err } = await flow({ oid: "0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a" });
    assert.match(err.message, /Not assigned/);
  });
  await check("Microsoft not available: no session", async () => {
    const before = (await q("SELECT count(*)::int n FROM enterprise_sessions")).rows[0].n;
    const { err } = await flow(() => new Response("{}", { status: 500 }));
    assert.match(err.message, /unavailable/);
    assert.equal((await q("SELECT count(*)::int n FROM enterprise_sessions")).rows[0].n, before);
  });
  await check("Deactivated account loses the session immediately", async () => {
    const { b } = await flow({ oid: STAFF });
    const cookie = "__Host-lukas=" + cookieOf(b.headers["set-cookie"], "__Host-lukas");
    assert.equal((await entra.session({ headers: { cookie } })).id, "m1");
    await q("UPDATE enterprise_users SET active=false WHERE id='m1'");
    assert.equal(await entra.session({ headers: { cookie } }), null);
    await q("UPDATE enterprise_users SET active=true WHERE id='m1'");
  });
  await check("Logging out deletes the session", async () => {
    const { b } = await flow({});
    const cookie = "__Host-lukas=" + cookieOf(b.headers["set-cookie"], "__Host-lukas");
    const r = fakeRes();
    await entra.end({ headers: { cookie } }, r);
    assert.match(r.headers["set-cookie"], /Max-Age=0/);
    assert.equal(await entra.session({ headers: { cookie } }), null);
  });
  await check("Invalid cookie values are not queried", async () => {
    assert.equal(await entra.session({ headers: { cookie: "__Host-lukas=' OR 1=1 --" } }), null);
    assert.equal(await entra.session({ headers: {} }), null);
  });
  await check("An object ID belongs to only one account", async () => {
    await assert.rejects(q(`UPDATE enterprise_users SET entra_id=$1 WHERE id='alt'`, [OWNER.toUpperCase()]), /duplicate|unique/i);
  });
  console.log(`OK — Entra-Anmeldung: ${ok} Prüfungen gegen echtes PostgreSQL.`);
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS ${ns} CASCADE`);
  await admin.end();
}
