// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { checkRoute } from "@workspace/lukas-core/model/route-policy";

const issuer = "https://auth.openai.com";
const endpoint = issuer + "/api/accounts/oauth/";
const resource = "https://api.openai.com/v1";
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const clientPattern = /^oaiapp_[A-Za-z0-9_-]{1,200}$/;
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const random = () => randomBytes(32).toString("base64url");
const digest = (s: string) => createHash("sha256").update(s).digest("base64url");

type Reason = "invalid" | "policy" | "expired" | "limit" | "unavailable" | "conflict";
export class GrantError extends Error {
  constructor(readonly reason: Reason) { super(reason); }
}

// A per-installation registration for one owner and one workspace. No OAuth
// token, login link, user name, email or authorization code is persisted.
export type Registration = { host: string; client?: string; subjectHash?: string; needsConsent?: boolean };
async function save(directory: string, value: Registration) {
  const temp = join(directory, randomUUID() + ".tmp");
  await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  await rename(temp, join(directory, "registration.json"));
}
async function registration(directory: string): Promise<Registration> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    const saved: Registration = JSON.parse(await readFile(join(directory, "registration.json"), "utf8"));
    if (!/^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(saved.host) ||
        (saved.client !== undefined || saved.subjectHash !== undefined) &&
          (!clientPattern.test(saved.client ?? "") || !/^[\w-]{43}$/.test(saved.subjectHash ?? "")))
      throw new GrantError("invalid");
    return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    const profile = { host: "urn:uuid:" + randomUUID() };
    await save(directory, profile);
    return profile;
  }
}

export function prepareLogin(profile: Registration, redirect: unknown) {
  if (typeof redirect !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/auth\/callback$/.test(redirect) ||
      Number(redirect.split(":")[2].split("/")[0]) > 65535) throw new GrantError("invalid");
  const nonce = random(), state = random(), verifier = random();
  const url = new URL(issuer + "/api/accounts/authorize");
  url.search = new URLSearchParams({
    client_id: profile.client ?? "dynamic_agent_client",
    ...(profile.client ? {} : { agent_name_hint: "L.U.K.A.S." }),
    ...(profile.needsConsent ? { prompt: "consent" } : {}),
    response_type: "code", scope: scopes, resource, ext_agent_host_id: profile.host,
    redirect_uri: redirect, state, nonce, code_challenge_method: "S256", code_challenge: digest(verifier),
  }).toString();
  return { profile, nonce, state, verifier, redirect, url: url.href, expires: Date.now() + 300_000 };
}
type Attempt = ReturnType<typeof prepareLogin>;
export function parseReturn(attempt: Attempt, callback: unknown) {
  if (Date.now() >= attempt.expires || typeof callback !== "string" || callback.length > 16384 ||
      !callback.startsWith(attempt.redirect + "?") || callback.includes("#")) throw new GrantError("invalid");
  const fields = new URLSearchParams(callback.slice(attempt.redirect.length + 1));
  if (fields.get("state") !== attempt.state || [...fields.keys()].some(k => fields.getAll(k).length !== 1))
    throw new GrantError("invalid");
  if (fields.has("error")) throw new GrantError("policy");
  const code = fields.get("code"), client = fields.get("client_id") ?? attempt.profile.client;
  if (!code || !client || !clientPattern.test(client) || attempt.profile.client && client !== attempt.profile.client)
    throw new GrantError("invalid");
  return { code, client };
}

type Tokens = {
  access_token: string; refresh_token: string; id_token?: string; expires_in: number;
  token_type: string; scope?: string;
};
const permits = (scopes?: string) => {
  const set = new Set(typeof scopes === "string" ? scopes.split(/\s+/) : []);
  return set.has("resource.invoke") && set.has("chatgpt.tokens.use.direct");
};
async function exchange(fields: Record<string, string>, transport: typeof fetch): Promise<Tokens> {
  const response = await transport(endpoint + "token", {
    method: "POST", body: new URLSearchParams({ ...fields, resource }),
    signal: AbortSignal.timeout(20_000), redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new GrantError(response.status === 429 ? "limit"
    : response.status === 400 || response.status === 401 ? "expired" : "unavailable");
  const tokens = await response.json() as Tokens;
  if (!tokens || !Number.isSafeInteger(tokens.expires_in) || tokens.expires_in < 60 ||
      typeof tokens.token_type !== "string" || tokens.token_type.toLowerCase() !== "bearer" ||
      [tokens.access_token, tokens.refresh_token].some(t => typeof t !== "string" || !t || /\s/.test(t)))
    throw new GrantError("expired");
  return tokens;
}

async function revoke(client: string, refresh: string, transport: typeof fetch) {
  if (!refresh) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 750));
    const reply = await transport(endpoint + "revoke", {
      method: "POST", body: new URLSearchParams({ client_id: client, token: refresh, token_type_hint: "refresh_token" }),
      redirect: "error", signal: AbortSignal.timeout(6000),
    }).catch(() => undefined);
    await reply?.body?.cancel().catch(() => {});
    if (reply?.status === 200) return true;
    if (reply && reply.status < 500) break;
  }
  return false;
}

// Only the dedicated Personal process owns the session. A request to close
// during rotation revokes the newest refresh token, never its predecessor.
export class PlanGrant {
  readonly session = randomUUID();
  readonly models: string[] = [];
  #access: string;
  #refresh: string;
  #deadline: number;
  #rotation?: Promise<void>;
  #closed = false;
  constructor(private readonly client: string, grant: Tokens, issued: number,
              private readonly transport: typeof fetch = fetch) {
    this.#access = grant.access_token;
    this.#refresh = grant.refresh_token;
    this.#deadline = issued + (grant.expires_in - 45) * 1000;
  }
  get closed() { return this.#closed; }
  get account() { return "ChatGPT …" + this.client.slice(-7); }
  async access(): Promise<string> {
    if (this.#closed) throw new GrantError("expired");
    if (Date.now() >= this.#deadline) {
      this.#rotation ??= this.rotate().finally(() => { this.#rotation = undefined; });
      await this.#rotation;
    }
    if (this.#closed || !this.#access) throw new GrantError("expired");
    return this.#access;
  }
  private async rotate() {
    const issued = Date.now();
    try {
      const updated = await exchange({ grant_type: "refresh_token", client_id: this.client,
        refresh_token: this.#refresh }, this.transport);
      this.#refresh = updated.refresh_token;
      if (updated.scope !== undefined && !permits(updated.scope)) throw new GrantError("policy");
      this.#access = updated.access_token;
      this.#deadline = issued + (updated.expires_in - 45) * 1000;
    } catch (error) {
      // The token may already have rotated even on a lost HTTP response.
      // Never replay it. A new interactive sign-in is required.
      this.#closed = true;
      this.#access = "";
      throw error instanceof GrantError ? error : new GrantError("expired");
    }
  }
  async loadModels() {
    const response = await this.transport(resource + "/models", {
      headers: { Authorization: "Bearer " + await this.access() }, redirect: "error",
      cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new GrantError(response.status === 429 ? "limit" : response.status === 401
      ? "expired" : response.status === 403 ? "policy" : "unavailable");
    const catalog = await response.json() as { models?: { slug?: string; visibility?: string }[] };
    for (const entry of catalog.models ?? []) {
      const slug = entry?.slug;
      if (entry?.visibility !== "list" || typeof slug !== "string" || !/^[\w.:-]{1,100}$/.test(slug)) continue;
      try { checkRoute({ model: slug, provider: "openai" }, "chat"); } catch { continue; }
      if (!this.models.includes(slug)) this.models.push(slug);
    }
    if (!this.models.length) throw new GrantError("policy");
  }
  async close() {
    this.#closed = true;
    await this.#rotation?.catch(() => {});
    const token = this.#refresh;
    this.#refresh = this.#access = "";
    return revoke(this.client, token, this.transport);
  }
}

export function planOAuth(
  directory = process.env.LUKAS_PERSONAL_PLAN_DIR || join(homedir(), ".lukas", "personal-plan"),
  transport: typeof fetch = fetch, resolveKey: JWTVerifyGetKey = keys,
) {
  let pending: Attempt | undefined;
  return {
    cancel() { pending = undefined; },
    async authorize(redirect: unknown) {
      pending = prepareLogin(await registration(directory), redirect);
      return { url: pending.url };
    },
    async connect(callback: unknown): Promise<PlanGrant> {
      const attempt = pending;
      pending = undefined;
      if (!attempt) throw new GrantError("invalid");
      const { code, client } = parseReturn(attempt, callback);
      const issued = Date.now();
      const tokens = await exchange({ client_id: client, grant_type: "authorization_code", code,
        code_verifier: attempt.verifier, redirect_uri: attempt.redirect }, transport);
      const grant = new PlanGrant(client, tokens, issued, transport);
      try {
        if (typeof tokens.id_token !== "string") throw new GrantError("invalid");
        const { payload } = await jwtVerify(tokens.id_token, resolveKey, {
          issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat", "nonce"],
        });
        if (payload.nonce !== attempt.nonce || !payload.sub?.trim() || (payload.iat ?? Infinity) > Date.now()/1000 + 5 ||
            (payload.azp !== undefined && payload.azp !== client) ||
            (Array.isArray(payload.aud) && payload.aud.length !== 1) ||
            (attempt.profile.subjectHash && attempt.profile.subjectHash !== digest(payload.sub)))
          throw new GrantError("invalid");
        const valid = permits(tokens.scope);
        await save(directory, { host: attempt.profile.host, client, subjectHash: digest(payload.sub), needsConsent: !valid });
        if (!valid) throw new GrantError("policy");
        await grant.loadModels();
        return grant;
      } catch (error) {
        await grant.close().catch(() => false);
        throw error instanceof GrantError ? error : new GrantError("invalid");
      }
    },
  };
}
