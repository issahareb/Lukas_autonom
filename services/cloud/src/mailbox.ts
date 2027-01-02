// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, RequestHandler } from "express";
import { ImapFlow } from "imapflow";
import { callback, exchange, gmailUnread, googleUrl, session } from "../../../artifacts/api-server/src/plugins/providers";
import { digest as sessionDigest } from "./secrets";
import type { Db } from "./db";

// Cloud never opens the operator's plugin vault or Personal IMAP credentials.
const hosts = new Map([
  ["icloud", "imap.mail.me.com"], ["fastmail", "imap.fastmail.com"],
  ["yahoo", "imap.mail.yahoo.com"], ["gmx", "imap.gmx.net"], ["webde", "imap.web.de"],
]);
const digest = (s: string) => createHash("sha256").update(s).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");
const valid = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
type Row = { revision: string; provider: string; sealed: string };
type Credential = { key: string; account: string; clientId?: string };

function googleConfig() {
  const clientId = process.env.LUKAS_CLOUD_GMAIL_CLIENT?.trim();
  const clientSecret = process.env.LUKAS_CLOUD_GMAIL_SECRET?.trim();
  const site = process.env.LUKAS_CLOUD_GMAIL_ORIGIN?.trim();
  if (!clientId || !clientSecret || !site) return;
  try { callback(site); } catch { return; }
  return { google: { clientId, clientSecret }, site };
}

// The public callback cannot create or change a grant. Only the authenticated
// phone has the PKCE verifier. Never forward a user-supplied return URL.
export const gmailReturn: RequestHandler = (req, res) => {
  const { state, code } = req.query;
  if (!valid(state) || typeof code !== "string" || !code || code.length > 4096) {
    res.redirect(303, "lukas://mailbox?cancel=1");
    return;
  }
  res.redirect(303, "lukas://mailbox?" + new URLSearchParams({ state, code }));
};

function binding(account: string, revision: string, provider: string) {
  return Buffer.from(["home-mail-v1", account, revision, provider].join(":"));
}
function seal(secret: Buffer, aad: Buffer, value: Credential) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, iv).setAAD(aad);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
function open(secret: Buffer, account: string, row: Row): Credential {
  const data = Buffer.from(row.sealed, "base64");
  const cipher = createDecipheriv("aes-256-gcm", secret, data.subarray(0, 12));
  cipher.setAAD(binding(account, row.revision, row.provider));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8"));
}

async function unread(provider: string, grant: Credential): Promise<number> {
  if (provider === "gmail") {
    const config = googleConfig();
    if (!config || !grant.clientId) throw Error("Unavailable");
    return gmailUnread(await session({ ...grant, id: "gmail" }, config, false));
  }
  const host = hosts.get(provider);
  if (!host) throw Error("Provider");
  const client = new ImapFlow({
    host, port: 993, secure: true, logger: false, auth: { user: grant.account, pass: grant.key },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
  });
  client.on("error", () => {});
  const timeout = setTimeout(() => client.close(), 12000);
  try {
    await client.connect();
    const status = await client.status("INBOX", { unseen: true });
    const count = status && status.unseen;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw Error("Unavailable");
    return count;
  } finally { clearTimeout(timeout); client.close(); }
}

export function mailboxRoutes(app: Express, db: Db, secret: Buffer | undefined,
  who: (req: Request) => string, bearer: (req: Request) => string | undefined,
  reads: RequestHandler, connects: RequestHandler) {
  const base = "/api/cloud/mailbox";
  const signed: RequestHandler = async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const result = await db.query(
      "SELECT 1 FROM accounts WHERE id=$1 AND guest_left IS NULL AND stopped_at IS NULL AND EXISTS (SELECT 1 FROM identities WHERE account_id=$1)", [who(req)]);
    if (!result.rows.length) return void res.sendStatus(403);
    next();
  };
  const lookup = async (account: string) => (await db.query<Row>(
    "SELECT revision,provider,sealed FROM home_mailboxes WHERE account_id=$1 AND sealed IS NOT NULL", [account])).rows[0];
  const info = async (account: string) => ({
    provider: (await lookup(account))?.provider ?? null,
    choices: secret ? [...(googleConfig() ? ["gmail"] : []), ...hosts.keys()] : [],
  });
  app.get(base, reads, signed, async (req, res) => { res.json(await info(who(req))); });
  app.delete(base, reads, signed, async (req, res) => {
    await db.query("DELETE FROM home_mailboxes WHERE account_id=$1", [who(req)]);
    res.json(await info(who(req)));
  });
  const pending = new Map<string, Promise<number>>();
  app.get(base + "/unread", reads, signed, async (req, res) => {
    const account = who(req), row = await lookup(account);
    if (!row || !secret) return void res.json({ unread: null });
    try {
      let work = pending.get(row.revision);
      if (!work) {
        work = unread(row.provider, open(secret, account, row)).finally(() => pending.delete(row.revision));
        pending.set(row.revision, work);
      }
      const count = await work;
      res.json({ unread: (await lookup(account))?.revision === row.revision ? count : null });
    } catch { res.json({ unread: null }); }
  });

  // Pending connections expire and contain hashes only. A second attempt,
  // logout or disconnect invalidates a delayed completion.
  async function reserve(req: Request, provider: string, state: string, proof: string) {
    const revision = randomUUID();
    const result = await db.query(
      `INSERT INTO home_mailboxes(account_id,revision,provider,state_hash,proof_hash,session_hash,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')
       ON CONFLICT(account_id) DO UPDATE SET revision=excluded.revision,provider=excluded.provider,
         state_hash=excluded.state_hash,proof_hash=excluded.proof_hash,session_hash=excluded.session_hash,expires_at=excluded.expires_at
       WHERE home_mailboxes.sealed IS NULL RETURNING revision`,
      [who(req), revision, provider, digest(state), digest(proof), sessionDigest(bearer(req)!)]);
    if (!result.rows.length) throw Error("Disconnect first");
    return revision;
  }
  async function save(req: Request, revision: string, provider: string, grant: Credential) {
    if (!secret) throw Error("Unavailable");
    const account = who(req);
    await unread(provider, grant);
    const sealed = seal(secret, binding(account, revision, provider), grant);
    const result = await db.query(
      `UPDATE home_mailboxes SET sealed=$4,state_hash=NULL,proof_hash=NULL,session_hash=NULL,expires_at=NULL
       WHERE account_id=$1 AND revision=$2 AND provider=$3 AND sealed IS NULL AND expires_at>now()
       AND session_hash=$5 AND EXISTS(SELECT 1 FROM sessions WHERE account_id=$1 AND digest=$5 AND expires_at>now())
       RETURNING revision`,
      [account, revision, provider, sealed, sessionDigest(bearer(req)!)]);
    if (!result.rows.length) throw Error("Expired");
    return info(account);
  }
  app.post(base + "/gmail", connects, signed, async (req, res) => {
    const config = googleConfig();
    if (!secret || !config) return void res.sendStatus(503);
    try {
      const state = nonce(), verifier = nonce();
      await reserve(req, "gmail", state, verifier);
      res.json({ url: googleUrl("gmail", state, digest(verifier), config.google, config.site), state, verifier });
    } catch { res.sendStatus(409); }
  });
  app.post(base + "/gmail/finish", connects, signed, async (req, res) => {
    const config = googleConfig(), { state, verifier, code } = req.body ?? {};
    if (!secret || !config || !valid(state) || !valid(verifier) || typeof code !== "string" || !code || code.length > 4096)
      return void res.sendStatus(400);
    try {
      const result = await db.query<{revision: string}>(
        `UPDATE home_mailboxes SET state_hash=NULL,proof_hash=NULL
         WHERE account_id=$1 AND provider='gmail' AND state_hash=$2 AND proof_hash=$3 AND session_hash=$4
         AND expires_at>now() AND sealed IS NULL RETURNING revision`,
        [who(req), digest(state), digest(verifier), sessionDigest(bearer(req)!)]);
      const row = result.rows[0];
      if (!row) return void res.sendStatus(409);
      const key = await exchange("gmail", code, verifier, config.google, config.site);
      res.json(await save(req, row.revision, "gmail", { key, clientId: config.google.clientId, account: "" }));
    } catch { res.sendStatus(409); }
  });
  app.put(base + "/imap", connects, signed, async (req, res) => {
    const { provider, user, password } = req.body ?? {};
    if (!secret || !hosts.has(provider) || typeof user !== "string" || !/^[^\s@]{1,128}@[^\s@]{1,190}$/.test(user)
        || typeof password !== "string" || !password.trim() || password.length > 512 || /[\r\n\0]/.test(password))
      return void res.sendStatus(400);
    try {
      const revision = await reserve(req, provider, nonce(), nonce());
      res.json(await save(req, revision, provider, { account: user, key: password }));
    } catch { res.sendStatus(409); }
  });
}
