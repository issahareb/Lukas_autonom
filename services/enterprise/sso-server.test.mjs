// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The real Enterprise Server with Entra configuration: key login is off, sessions are only via the
 * cookie, writing requests need their own head, accounts are created via Entra object ID and
 * deactivate ends the session. The Microsoft part itself is in identity.test.mjs. Only against a
 * disposable PostgreSQL on 127.0.0.1.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_URL;
assert.equal(new URL(url).hostname, "127.0.0.1");
const ns = "sso_" + crypto.randomBytes(6).toString("hex");
const db = new URL(url);
db.searchParams.set("options", "-c search_path=" + ns + ",public");
const admin = new pg.Client({ connectionString: url });
await admin.connect();
const pool = new pg.Pool({ connectionString: db.href, max: 2 });
const q = (sql, args) => pool.query(sql, args);
const hash = (x) => crypto.createHash("sha256").update(x).digest("hex");
const OWNER = "99999999-8888-7777-6666-555555555555";
const STAFF = "12345678-1234-1234-1234-123456789abc";
const port = 18000 + (process.pid % 1000);
const base = "http://127.0.0.1:" + port;
let child, ok = 0;
const check = async (name, fn) => { await fn(); ok++; console.log("  ok  ", name); };
const env = (extra) => ({
  PATH: process.env.PATH,
  PORT: String(port),
  ENTERPRISE_BIND_HOST: "127.0.0.1",
  DATABASE_URL: db.href,
  ENTERPRISE_ISOLATED_DB: "true",
  ENTERPRISE_PLUGIN_KEY: crypto.randomBytes(32).toString("hex"),
  ENTERPRISE_ALLOWED_MODELS: "openai:gpt-6-luna",
  AI_INTEGRATIONS_OPENAI_API_KEY: "fixture",
  AI_INTEGRATIONS_OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
  ENTERPRISE_ENTRA_TENANT: "11111111-2222-3333-4444-555555555555",
  ENTERPRISE_ENTRA_CLIENT: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  ENTERPRISE_ENTRA_SECRET: "geheim",
  ENTERPRISE_ENTRA_OWNER: OWNER,
  ENTERPRISE_URL: "https://lukas.example",
  ...extra,
});
function start(extra = {}) {
  const c = spawn(process.execPath, ["services/enterprise/server.mjs"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: env(extra),
  });
  c.out = "";
  c.stdout.on("data", (d) => (c.out += d));
  c.stderr.on("data", (d) => (c.out += d));
  return c;
}
async function ready(c) {
  for (let i = 0; i < 120; i++) {
    if (c.exitCode !== null) throw Error("Server failed:\n" + c.out);
    try { if ((await fetch(base + "/health")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error("Server not ready:\n" + c.out);
}
async function exited(c) {
  for (let i = 0; i < 100 && c.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
  return c.exitCode;
}
async function session(uid) {
  const token = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO enterprise_sessions(digest,user_id,expires) VALUES($1,$2,now()+interval '1 hour')", [hash(token), uid]);
  return "__Host-lukas=" + token;
}
const call = (path, { cookie, data, header = true, bearer } = {}) =>
  fetch(base + path, {
    method: data === undefined ? "GET" : "POST",
    redirect: "manual",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(bearer ? { authorization: "Bearer " + bearer } : {}),
      ...(header ? { "x-lukas-request": "1" } : {}),
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });

try {
  await admin.query("CREATE SCHEMA " + ns);
  await check("Half Entra configuration prevents the start", async () => {
    const c = start({ ENTERPRISE_ENTRA_SECRET: "" });
    assert.notEqual(await exited(c), 0);
    assert.match(c.out, /Entra configuration incomplete/);
  });
  await check("Test key and Entra together prevent the start", async () => {
    const c = start({ ENTERPRISE_TRIAL_SHA256: "a".repeat(64) });
    assert.notEqual(await exited(c), 0);
    assert.match(c.out, /Trial keys need key sign-in/);
  });

  child = start({ ENTERPRISE_BOOTSTRAP_TOKEN: "x".repeat(40),
    ENTERPRISE_PANEL_ORIGINS: "https://shop.example.org" });
  await ready(child);
  await check("/health reports SSO", async () => {
    assert.equal((await (await fetch(base + "/health")).json()).sso, true);
  });
  await check("Bootstrap key does not register", async () => {
    assert.equal((await call("/api/state", { bearer: "x".repeat(40) })).status, 401);
  });
  await check("/oidc/login leads to Microsoft with PKCE", async () => {
    const r = await call("/oidc/login");
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get("location"));
    assert.equal(loc.hostname, "login.microsoftonline.com");
    assert.equal(loc.searchParams.get("redirect_uri"), "https://lukas.example/oidc/callback");
    assert.match(r.headers.get("set-cookie"), /__Host-flow=.*SameSite=Lax/);
  });
  await check("Erroneous return ends on the homepage without session", async () => {
    const r = await call("/oidc/callback?code=a&state=b");
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "/?anmeldung=abgelehnt");
    assert.equal(r.headers.get("set-cookie"), null);
    const ev = (await q("SELECT event FROM enterprise_events WHERE agent='login' ORDER BY id DESC LIMIT 1")).rows[0];
    assert.match(ev.event, /^entra_denied:/);
  });
  if (process.env.ENTERPRISE_BROWSER_TEST === "1")
    await check("Exclusive Microsoft sign-in in German and English", async () => {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH});
      try {
        for (const [locale, signIn, accessError] of [
          ["de-DE", "Mit Microsoft anmelden", /keinem aktiven Zugang/],
          ["en-US", "Sign in with Microsoft", /has no active access/],
        ]) {
          const page = await browser.newPage({ locale });
          const errors = [];
          page.on("pageerror", (e) => errors.push(e.message));
          await page.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
          await page.goto(base + "/?anmeldung=abgelehnt");
          await page.waitForSelector("#entraLogin:not([hidden])");
          assert.equal(await page.isVisible("#access"), false);
          assert.equal(await page.getAttribute('#entraLogin a', "href"), "/oidc/login");
          assert.equal(await page.getAttribute("html", "lang"), locale.slice(0, 2));
          assert.equal((await page.textContent("#entraLogin a")).trim(), signIn);
          assert.match(await page.textContent("#entraError"), accessError);
          // A blocked stylesheet can still be fetched with HTTP 200. Check
          // both the active CSS rules and the actual layout at phone width.
          for (const width of [390, 1440]) {
            await page.setViewportSize({width, height: 844});
            const styles = await page.evaluate(() => {
              const css = [...document.styleSheets].find(s => s.href === new URL("/workspace.css", location.href).href);
              return {
                applied: !!css?.cssRules.length,
                modes: getComputedStyle(document.querySelector("#chat .modes")).display,
              };
            });
            assert.equal(styles.applied, true, "workspace.css must apply at " + width + "px");
            if (width === 390) assert.equal(styles.modes, "grid");
          }
          assert.deepEqual(errors, []);
          await page.close();
        }
      } finally {
        await browser.close();
      }
    });
  const owner = await session("owner");
  await check("Management is assigned to the Entra ID and logs in via cookie", async () => {
    assert.equal((await q("SELECT entra_id FROM enterprise_users WHERE id='owner'")).rows[0].entra_id, OWNER);
    const r = await call("/api/state", { cookie: owner });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).user.id, "owner");
  });
  await check("Panel uses the current Entra session and rejects missing headers, keys and stale identities", async () => {
    const view = await call("/panel/review");
    assert.equal(view.headers.get("x-frame-options"), "DENY");
    assert.match(await view.text(), /data-login="sso"/);
    assert.equal((await call("/api/panel/access", { bearer: "x".repeat(40) })).status, 401);
    assert.equal((await call("/api/panel/access", { cookie: owner, header: false })).status, 403);
    const access = await call("/api/panel/access", { cookie: owner });
    assert.equal(access.status, 200);
    const info = await access.json();
    assert.equal(info.employee.id, "owner");
    assert.deepEqual(Object.keys(info).sort(), ["agents", "employee", "models"]);
    assert.equal((await call("/api/panel/run", { cookie: owner, header: false, data: {} })).status, 401);
    assert.equal((await call("/api/panel/run", { cookie: owner, data: {
      host: "https://shop.example.org", record: { ref: "SO-10", stage: "open", kind: "order" },
      requestId: crypto.randomUUID(), language: "en", reviewed: true, employee: "another-account",
      question: "Draft an answer", agent: "writer", model: "openai:gpt-6-luna",
    } })).status, 403);
    assert.equal((await q("SELECT FROM enterprise_runs WHERE channel='panel'")).rowCount, 0);
  });
  await check("Security status only for management", async () => {
    assert.equal((await (await call("/api/state", { cookie: owner })).json()).backups, null);
    await q("CREATE TABLE enterprise_snapshots (id uuid PRIMARY KEY, bytes bigint NOT NULL, digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz, restored_at timestamptz)");
    await q("INSERT INTO enterprise_snapshots(id,bytes,digest,verified_at) VALUES($1,10,'x',now())", [crypto.randomUUID()]);
    const b = (await (await call("/api/state", { cookie: owner })).json()).backups;
    assert.equal(b.count, 1);
    assert.ok(b.last && b.verified && !b.restored);
  });
  await check("Writing request without own head is rejected", async () => {
    const r = await call("/api/history/clear", { cookie: owner, data: { agent: "knowledge" }, header: false });
    assert.equal(r.status, 401);
  });
  await check("Account without Entra-ID is not created", async () => {
    const r = await call("/api/users", { cookie: owner, data: { name: "Mia", role: "employee", agents: ["knowledge"] } });
    assert.equal(r.status, 400);
  });
  let staffId;
  await check("Account with Entra-ID is created without a key", async () => {
    const r = await call("/api/users", { cookie: owner, data: { name: "Mia", role: "employee", agents: ["knowledge"], entraId: STAFF.toUpperCase(), trial48h: true } });
    assert.equal(r.status, 201);
    const j = await r.json();
    assert.equal(j.token, undefined);
    staffId = j.id;
    const row = (await q("SELECT entra_id,trial_48h FROM enterprise_users WHERE id=$1", [staffId])).rows[0];
    assert.equal(row.entra_id, STAFF);
    assert.equal(row.trial_48h, false, "48-Stunden-Testzugang gibt es nur mit Schlüssel");
  });
  await check("same Entra ID not a second time", async () => {
    const r = await call("/api/users", { cookie: owner, data: { name: "Mia 2", role: "employee", agents: ["knowledge"], entraId: STAFF } });
    assert.equal(r.status, 400);
  });
  await check("Permissions: only own visible, management refuses and clarifies", async () => {
    const staff = await session(staffId);
    const payload = JSON.stringify({ list_id: "111", name: "Angebot prüfen" });
    const open = (await q("INSERT INTO enterprise_actions(user_id,agent,kind,payload) VALUES($1,'project','clickup_task',$2) RETURNING id", [staffId, payload])).rows[0].id;
    const vague = (await q("INSERT INTO enterprise_actions(user_id,agent,kind,payload,status) VALUES($1,'project','clickup_task',$2,'unklar') RETURNING id", [staffId, payload])).rows[0].id;
    const mine = (await (await call("/api/state", { cookie: staff })).json()).actions;
    assert.deepEqual(mine.map((a) => Number(a.id)).sort(), [Number(open), Number(vague)].sort());
    assert.equal((await call("/api/actions/decide", { cookie: owner, data: { id: String(open), approve: true } })).status, 400);
    assert.equal((await call("/api/actions/decide", { cookie: owner, data: { id: Number(open), approve: true }, header: false })).status, 401);
    assert.equal((await call("/api/actions/decide", { cookie: owner, data: { id: Number(open), approve: true } })).status, 403, "nur wer vorschlägt, führt aus");
    assert.equal((await call("/api/actions/resolve", { cookie: staff, data: { id: Number(vague) } })).status, 403);
    const r = await call("/api/actions/decide", { cookie: owner, data: { id: Number(open), approve: false } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).status, "abgelehnt");
    assert.equal((await call("/api/actions/decide", { cookie: staff, data: { id: Number(open), approve: true } })).status, 409);
    assert.equal((await call("/api/actions/resolve", { cookie: owner, data: { id: Number(vague) } })).status, 200);
    const events = (await q("SELECT event FROM enterprise_events WHERE event LIKE 'action_%' ORDER BY id")).rows.map((e) => e.event);
    assert.deepEqual(events, [`action_rejected:${open}:abgelehnt`, `action_resolved:${vague}`]);
  });
  await check("Deactivate ends the session immediately", async () => {
    const staff = await session(staffId);
    const seen = await call("/api/state", { cookie: staff });
    assert.equal(seen.status, 200);
    assert.equal((await seen.json()).backups, null, "Mitarbeiter sehen keinen Sicherungsstand");
    const r = await call("/api/users/update", { cookie: owner, data: { id: staffId, role: "employee", agents: ["knowledge"], active: false } });
    assert.equal(r.status, 200);
    assert.equal((await call("/api/state", { cookie: staff })).status, 401);
    assert.equal((await call("/api/panel/access", { cookie: staff })).status, 401);
    assert.equal((await q("SELECT count(*)::int n FROM enterprise_sessions WHERE user_id=$1", [staffId])).rows[0].n, 0);
  });
  await check("Logging out deletes the session", async () => {
    assert.equal((await call("/api/logout", { cookie: owner, data: {}, header: false })).status, 403);
    const r = await call("/api/logout", { cookie: owner, data: {} });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await call("/api/state", { cookie: owner })).status, 401);
    assert.equal((await call("/api/panel/access", { cookie: owner })).status, 401);
  });
  child.kill("SIGTERM");
  await exited(child);

  await check("without Entra: key login as before, old cookie sessions do not apply", async () => {
    const stale = await session("owner");
    const key = crypto.randomBytes(32).toString("hex");
    const c = start({ ENTERPRISE_ENTRA_TENANT: "", ENTERPRISE_ENTRA_CLIENT: "", ENTERPRISE_ENTRA_SECRET: "", ENTERPRISE_ENTRA_OWNER: "", ENTERPRISE_BOOTSTRAP_TOKEN: key });
    child = c;
    await ready(c);
    assert.equal((await (await fetch(base + "/health")).json()).sso, false);
    assert.equal((await call("/api/state", { bearer: key })).status, 200);
    assert.equal((await call("/api/state", { cookie: stale })).status, 401);
    assert.equal((await call("/oidc/login")).status, 401);
    c.kill("SIGTERM");
    await exited(c);
  });
  console.log(`OK — Enterprise-Server mit Entra: ${ok} Prüfungen.`);
} finally {
  if (child && child.exitCode === null) child.kill("SIGKILL");
  await pool.end();
  await admin.query("DROP SCHEMA IF EXISTS " + ns + " CASCADE");
  await admin.end();
}
