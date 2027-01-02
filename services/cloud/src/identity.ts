// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Who is this? Apple and Google answer with a signed token that the app hands over, X with a code that
 * this service trades in itself, e-mail with a code that only the owner of the mailbox can read. All of
 * them end in the same place: one account with a session. There are no passwords, so none can be stolen.
 *
 * TWO WAYS, ONE ACCOUNT: whoever signs in with Google today and by e-mail tomorrow should find the
 * same conversations. That is only safe if the address is proven. Apple proves it for its accounts,
 * Google for its own addresses (gmail.com and managed domains). For every other address Google only
 * knew once that it was right. Then a code decides, once.
 */
import { randomInt, randomUUID } from "node:crypto";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";
import type pg from "pg";
import type { Config } from "./config";
import { inTransaction, type Db } from "./db";
import { digest, isToken, randomToken, same } from "./secrets";

type Provider = "apple" | "google" | "x" | "email";
export type Person = { provider: Provider; subject: string; email: string; proven: boolean; name: string };
export type SignedIn = { token: string; account: string; created: boolean };
export type Outcome = SignedIn | { confirm: string; ticket: string };
/** The person can do something about it. Everything else is an error of ours. */
export class Refused extends Error {
  constructor(readonly reason: "expired" | "invalid" | "tooMany" | "address" | "mail" | "invite" | "guest" | "device", readonly status = 400) { super(reason); }
}

const APPLE = "https://appleid.apple.com", X = "https://api.x.com/2/";
/** Where X sends the browser. From there it goes on to the app (app.ts). */
export const xReturn = (address: string) => address + "/api/cloud/x/callback";
const DAYS = 90;
export function cleanAddress(value: unknown): string {
  const address = typeof value === "string" ? value.trim().toLowerCase() : "";
  // No checking of all rules of the standard: the code only arrives at a real address.
  if (address.length > 254 || !/^[^\s@<>,;:"\\()[\]]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}$/.test(address)) throw new Refused("address");
  return address;
}
const cleanName = (value: unknown) => (typeof value === "string" ? value.replace(/[\p{C}<>]/gu, "").trim().slice(0, 80) : "");

type Keys = { apple: JWTVerifyGetKey; google: JWTVerifyGetKey };
type Send = (to: string, code: string, language: string) => Promise<void>;

export class Identity {
  private readonly keys: Keys;
  constructor(private readonly pool: pg.Pool, private readonly config: Config, private readonly send: Send | undefined,
              private readonly deps: { keys?: Keys; fetch?: typeof fetch } = {}) {
    this.keys = deps.keys ?? {
      apple: createRemoteJWKSet(new URL(APPLE + "/auth/keys")),
      google: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
    };
  }

  /** A number for one sign-in. A token that was copied somewhere else does not carry it. */
  async nonce(): Promise<string> {
    const value = randomToken();
    await this.pool.query("INSERT INTO nonces VALUES($1,now()+interval '10 minutes')", [digest(value)]);
    return value;
  }

  private async claims(token: unknown, nonce: unknown, keys: JWTVerifyGetKey, issuer: string[], audience: string): Promise<JWTPayload> {
    if (typeof token !== "string" || token.length > 8192 || !isToken(nonce)) throw new Refused("invalid", 401);
    // Used up before the check, so that a second try with the same number never succeeds.
    const used = await this.pool.query("DELETE FROM nonces WHERE digest=$1 AND expires_at>now()", [digest(nonce)]);
    if (!used.rowCount) throw new Refused("expired", 401);
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, keys, { algorithms: ["RS256"], issuer, audience, clockTolerance: 30, requiredClaims: ["sub", "exp", "iat"] }));
    } catch (error) {
      const code = String((error as { code?: unknown }).code);
      // Apple or Google not reachable is not the fault of the person.
      if (!code.startsWith("ERR_J") || code === "ERR_JWKS_TIMEOUT" || code === "ERR_JOSE_GENERIC") throw error;
      throw new Refused("invalid", 401);
    }
    // The app passes on only the fingerprint of the number, so that the number itself never leaves this pair.
    if (typeof payload.nonce !== "string" || !same(payload.nonce, digest(nonce))) throw new Refused("invalid", 401);
    return payload;
  }

  async apple(input: { token?: unknown; nonce?: unknown; name?: unknown }, loose?: string): Promise<Outcome> {
    if (!this.config.apple) throw new Refused("invalid", 404);
    const claims = await this.claims(input.token, input.nonce, this.keys.apple, [APPLE], this.config.app);
    const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
    // Apple tells the name only to the app, and only the first time. It is a greeting, not a proof.
    return this.enter({ provider: "apple", subject: claims.sub!, email, proven: !!email && String(claims.email_verified) === "true", name: cleanName(input.name) }, loose);
  }

  async google(input: { token?: unknown; nonce?: unknown }, loose?: string): Promise<Outcome> {
    if (!this.config.google) throw new Refused("invalid", 404);
    const claims = await this.claims(input.token, input.nonce, this.keys.google, ["https://accounts.google.com", "accounts.google.com"], this.config.google.client);
    const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
    const proven = !!email && claims.email_verified === true && (/@(?:gmail|googlemail)\.com$/.test(email) || typeof claims.hd === "string" && !!claims.hd);
    return this.enter({ provider: "google", subject: claims.sub!, email, proven, name: cleanName(claims.name) }, loose);
  }

  /**
   * The app brings the code from the browser and the number only it knows (PKCE). This service trades it in
   * itself: a finished token could have been issued to any other app. X is asked for the name only, not for the
   * address, and its access ends again right away.
   */
  async x(input: { code?: unknown; verifier?: unknown }, loose?: string): Promise<Outcome> {
    const { x } = this.config, fetcher = this.deps.fetch ?? fetch;
    if (!x) throw new Refused("invalid", 404);
    const { code, verifier } = input;
    if (typeof code !== "string" || !code || code.length > 2048 || typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) throw new Refused("invalid", 401);
    const ask = (path: string, form: Record<string, string>) => fetcher(X + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ client_id: x.client, ...form }),
      headers: { "content-type": "application/x-www-form-urlencoded", ...(x.secret ? { authorization: "Basic " + Buffer.from(encodeURIComponent(x.client) + ":" + encodeURIComponent(x.secret)).toString("base64") } : {}) },
    });
    const answer = await ask("oauth2/token", { grant_type: "authorization_code", code, redirect_uri: xReturn(x.address), code_verifier: verifier });
    if (answer.status === 400 || answer.status === 401) throw new Refused("expired", 401);
    const { access_token: token } = answer.ok ? await answer.json() as { access_token?: unknown } : {};
    if (typeof token !== "string") throw Error("X did not trade the code: " + answer.status);
    const me = await fetcher(X + "users/me", { redirect: "error", signal: AbortSignal.timeout(10_000), headers: { authorization: "Bearer " + token } });
    await ask("oauth2/revoke", { token, token_type_hint: "access_token" }).catch(() => undefined);
    const { data } = me.ok ? await me.json() as { data?: { id?: unknown; name?: unknown } } : {};
    if (typeof data?.id !== "string" || !/^\d{1,30}$/.test(data.id)) throw Error("X did not say who it is: " + me.status);
    return this.enter({ provider: "x", subject: data.id, email: "", proven: false, name: cleanName(data.name) }, loose);
  }

  private async enter(person: Person, loose?: string): Promise<Outcome> {
    const known = await this.pool.query("SELECT 1 FROM identities WHERE provider=$1 AND subject=$2", [person.provider, person.subject]);
    if (!known.rowCount && person.email && !person.proven && this.send) {
      const ticket = randomToken();
      await this.pool.query("INSERT INTO tickets VALUES($1,$2,$3,$4,$5,now()+interval '15 minutes')",
        [digest(ticket), person.provider, person.subject, person.email, person.name]);
      return { confirm: person.email, ticket };
    }
    return inTransaction(this.pool, (client) => this.attach(client, person, loose));
  }

  /** An account that nobody has signed in to yet, for an invitation or a guest. Whoever holds the session has it. */
  async open(client: Db, questions?: number): Promise<SignedIn> {
    const account = await this.row(client, "", "");
    if (questions !== undefined) await client.query("UPDATE accounts SET guest_left=$2 WHERE id=$1", [account, questions]);
    return { token: await this.session(client, account), account, created: true };
  }
  private async row(client: Db, name: string, email: string): Promise<string> {
    const account = randomUUID();
    await client.query("INSERT INTO accounts(id,name,email) VALUES($1,$2,$3)", [account, name, email]);
    return account;
  }
  private async session(client: Db, account: string): Promise<string> {
    const token = randomToken();
    await client.query("INSERT INTO sessions(digest,account_id,expires_at) VALUES($1,$2,now()+make_interval(days=>$3))", [digest(token), account, DAYS]);
    await client.query(`INSERT INTO operator_activity(account_id,day,kind,n,failures,last_at)
      VALUES($1,(now() AT TIME ZONE 'UTC')::date,'sign_in',1,0,now())
      ON CONFLICT(account_id,day,kind) DO UPDATE SET n=operator_activity.n+1,last_at=greatest(operator_activity.last_at,excluded.last_at)`,[account]);
    return token;
  }

  /**
   * Finds the account of this person, or opens one. `loose` is the account they have used until now
   * without signing in. It becomes theirs, and nothing in it is lost.
   */
  private async attach(client: pg.PoolClient, person: Person, loose?: string): Promise<SignedIn> {
    // Two sign-ins of the same person at the same moment must not open two accounts.
    for (const key of [person.provider + ":" + person.subject, ...(person.proven ? ["email:" + person.email] : [])].sort())
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
    const find = async (provider: Provider, subject: string) =>
      (await client.query<{ account_id: string }>("SELECT account_id FROM identities WHERE provider=$1 AND subject=$2", [provider, subject])).rows[0]?.account_id;
    let account = await find(person.provider, person.subject) ?? (person.proven ? await find("email", person.email) : undefined);
    const created = !account;
    // Only an account without any sign-in can be taken over. Everybody else's stays where it is.
    if(loose && account && loose!==account) await client.query("SELECT pg_advisory_xact_lock(726513912)");
    const own = loose && loose !== account && (await client.query("SELECT 1 FROM accounts a WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM identities WHERE account_id=a.id) FOR UPDATE", [loose])).rowCount ? loose : undefined;
    if (!account && own) {
      account = own;
      await client.query("UPDATE accounts SET name=CASE WHEN name='' THEN $2 ELSE name END, email=$3, guest_left=NULL WHERE id=$1", [account, person.name, person.email]);
    } else if (!account) account = await this.row(client, person.name, person.email);
    else if (own) await carry(client, own, account);
    else if (person.name) await client.query("UPDATE accounts SET name=$2 WHERE id=$1 AND name=''", [account, person.name]);
    await client.query("INSERT INTO identities(provider,subject,account_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [person.provider, person.subject, account]);
    if (person.proven) {
      await client.query("INSERT INTO identities(provider,subject,account_id) VALUES('email',$1,$2) ON CONFLICT DO NOTHING", [person.email, account]);
      await client.query("UPDATE accounts SET email=$2 WHERE id=$1 AND email=''", [account, person.email]);
    }
    return { token: await this.session(client, account), account, created };
  }

  /** The answer is the same for known and unknown addresses. Nobody learns here who has an account. */
  async sendCode(input: { email?: unknown }, language: string): Promise<void> {
    if (!this.send) throw new Refused("invalid", 404);
    const email = cleanAddress(input.email), code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const stored = await this.pool.query(
      `INSERT INTO codes(email,digest,expires_at) VALUES($1,$2,now()+interval '10 minutes')
       ON CONFLICT (email) DO UPDATE SET digest=excluded.digest, attempts=0, sent_at=now(), expires_at=excluded.expires_at,
         sent=CASE WHEN codes.first_at<now()-interval '1 hour' THEN 1 ELSE codes.sent+1 END,
         first_at=CASE WHEN codes.first_at<now()-interval '1 hour' THEN now() ELSE codes.first_at END
       WHERE codes.sent_at<now()-interval '45 seconds' AND (codes.sent<5 OR codes.first_at<now()-interval '1 hour')`,
      [email, digest(email + ":" + code)]);
    if (!stored.rowCount) throw new Refused("tooMany", 429);
    try { await this.send(email, code, language); } catch {
      // Without a mail, the wait for the next try would be pointless.
      await this.pool.query("UPDATE codes SET sent_at=now()-interval '1 minute' WHERE email=$1", [email]);
      throw new Refused("mail", 502);
    }
  }

  async withCode(input: { email?: unknown; code?: unknown; ticket?: unknown }, loose?: string): Promise<SignedIn> {
    const email = cleanAddress(input.email), code = String(input.code ?? "").replace(/\s/g, "");
    // The try counts before the comparison. Many at once do not get more than five.
    const { rows: [row] } = await this.pool.query<{ digest: string }>(
      "UPDATE codes SET attempts=attempts+1 WHERE email=$1 AND expires_at>now() AND attempts<5 RETURNING digest", [email]);
    if (!row) throw new Refused("expired", 401);
    if (!same(row.digest, digest(email + ":" + code))) throw new Refused("invalid", 401);
    return inTransaction(this.pool, async (client) => {
      const used = await client.query("DELETE FROM codes WHERE email=$1 AND digest=$2", [email, row.digest]);
      if (!used.rowCount) throw new Refused("expired", 401);
      const signedIn = await this.attach(client, { provider: "email", subject: email, email, proven: true, name: "" }, loose);
      if (isToken(input.ticket)) {
        // The code proved the address, so the Google account that names it belongs here too.
        const { rows: [ticket] } = await client.query<{ provider: Provider; subject: string; name: string }>(
          "DELETE FROM tickets WHERE digest=$1 AND email=$2 AND expires_at>now() RETURNING provider,subject,name", [digest(input.ticket), email]);
        if (ticket) {
          await client.query("INSERT INTO identities(provider,subject,account_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [ticket.provider, ticket.subject, signedIn.account]);
          await client.query("UPDATE accounts SET name=$2 WHERE id=$1 AND name=''", [signedIn.account, ticket.name]);
        }
      }
      return signedIn;
    });
  }

  /** The account behind a session. One in use stays valid, one that was forgotten ends after 90 days. */
  async account(token: unknown): Promise<string | undefined> {
    if (!isToken(token)) return;
    const { rows: [row] } = await this.pool.query<{ account_id: string; stale: boolean }>(
      "SELECT account_id, seen_at<now()-interval '1 day' AS stale FROM sessions WHERE digest=$1 AND expires_at>now()", [digest(token)]);
    if (row?.stale) await this.pool.query("UPDATE sessions SET seen_at=now(), expires_at=now()+make_interval(days=>$2) WHERE digest=$1", [digest(token), DAYS]);
    return row?.account_id;
  }
  async signOut(token: string): Promise<void> { await this.pool.query("DELETE FROM sessions WHERE digest=$1", [digest(token)]); }

  /**
   * Ends the sign-in at Apple when an account is deleted. The app asks Apple for a fresh code just
   * before, so no long-lived Apple key of any person has to be stored here.
   */
  async revokeApple(code: unknown): Promise<boolean> {
    const { apple, app } = this.config, fetcher = this.deps.fetch ?? fetch;
    if (!apple || typeof code !== "string" || !code || code.length > 2048) return false;
    const secret = await new SignJWT().setProtectedHeader({ alg: "ES256", kid: apple.keyId })
      .setIssuer(apple.team).setSubject(app).setAudience(APPLE).setIssuedAt().setExpirationTime("5m").sign(await importPKCS8(apple.key, "ES256"));
    const ask = (path: string, body: Record<string, string>) => fetcher(APPLE + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: app, client_secret: secret, ...body }),
    });
    const answer = await ask("/auth/token", { grant_type: "authorization_code", code });
    if (!answer.ok) return false;
    const { refresh_token: refresh } = await answer.json() as { refresh_token?: string };
    return !!refresh && (await ask("/auth/revoke", { token: refresh, token_type_hint: "refresh_token" })).ok;
  }
}

/** Everything of one account moves to the other. The earlier start of a window counts, so moving never refills it. */
async function carry(client: Db, from: string, to: string): Promise<void> {
  // Two months of the same plan become one, with what both have cost.
  await client.query(`UPDATE charges c SET quota_id=mine.id FROM quotas mine, quotas q WHERE mine.account_id=$2 AND q.account_id=$1 AND mine.plan=q.plan AND mine.is_temporary=q.is_temporary AND mine.purchase IS NOT DISTINCT FROM q.purchase AND mine.ends_at>now() AND q.ends_at>now() AND c.quota_id=q.id`, [from, to]);
  await client.query("UPDATE quotas q SET ends_at=now() WHERE account_id=$1 AND ends_at>now() AND EXISTS (SELECT 1 FROM quotas WHERE account_id=$2 AND plan=q.plan AND is_temporary=q.is_temporary AND purchase IS NOT DISTINCT FROM q.purchase AND ends_at>now())", [from, to]);
  for (const table of ["vault_files", "conversations", "charges", "invites", "purchases", "quotas"]) await client.query(`UPDATE ${table} SET account_id=$2 WHERE account_id=$1`, [from, to]);
  // Jobs with a conversation went with it.
  await client.query("UPDATE jobs SET account_id=$2 WHERE account_id=$1", [from, to]);
  await client.query("UPDATE facts f SET account_id=$2 WHERE account_id=$1 AND NOT EXISTS (SELECT 1 FROM facts WHERE account_id=$2 AND lower(text)=lower(f.text))", [from, to]);
  await client.query(
    `UPDATE accounts a SET name=CASE WHEN a.name='' THEN b.name ELSE a.name END, profile=b.profile || a.profile, met_at=coalesce(a.met_at,b.met_at),
       session_start=least(a.session_start,b.session_start), week_start=least(a.week_start,b.week_start) FROM accounts b WHERE a.id=$2 AND b.id=$1`, [from, to]);
  await client.query("UPDATE computers SET account_id=$2 WHERE account_id=$1 AND NOT EXISTS (SELECT 1 FROM computers WHERE account_id=$2)", [from, to]);
  await client.query("UPDATE own_keys k SET account_id=$2 WHERE account_id=$1 AND NOT EXISTS (SELECT 1 FROM own_keys WHERE account_id=$2 AND provider=k.provider)", [from, to]);
  await client.query("DELETE FROM accounts WHERE id=$1", [from]);
}

export async function deleteAccount(db: Db, account: string): Promise<void> {
  await db.query("DELETE FROM codes WHERE email IN (SELECT subject FROM identities WHERE account_id=$1 AND provider='email')", [account]);
  await db.query("DELETE FROM accounts WHERE id=$1", [account]);
}
