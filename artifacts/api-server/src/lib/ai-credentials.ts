// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { inferenceMode, loopbackEndpoint, EUROPE_API } from "@workspace/lukas-core/model/inference-mode";
import { modelRoutePolicyMessages } from "@workspace/lukas-core/locales/de";
import { providerHelp } from "@workspace/lukas-core/model/provider-help";
import { libAiCredentialsMessages as localizedCopy } from "../locales/de";
/*
 * Connect AI — without hoster variables, right in the assistant or dashboard. The model is the setup
 * path of Hermes Agent (NousResearch, MIT): a single catalog of all providers, separately by HOW you
 * connect — login (OAuth), your own key, locally. What makes Lukas better: - Each key is checked
 * against the provider BEFORE saving (retrieve model list). No "stored" that fails in the first chat
 * with 401. - Placeholders ("sk-xxxx", "your_api_key_here") and exchanged keys (anthropic key in the
 * OpenAI field) are immediately recognized. - Local servers (Ollama, LM Studio, llama.cpp, vLLM,
 * Jan) are searched instead of queried; found models are available for selection. - The login runs
 * in the browser or in the open AI field. The program window itself (OpenRouter, PKCE) — no
 * terminal, no copying. Keys are just locked up in the database (vault.ts) and never leave the
 * server; the dashboard sees the last four characters. Deliberately NOT offered: "Login with
 * ChatGPT-/Claude-Subscription".These registrations are intended for the apps of the providers
 * themselves; to use them in a third-party program violates their terms and conditions and may cost
 * the account.
 */
import { db, aiCredentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { decrypt, vaultReady, encrypt } from "./vault";
import { operatorFetch } from "./network-guard";
import { logger } from "./logger";

export type AiAccessId = "openai" | "anthropic" | "google" | "openrouter" | "endpunkt";
export type AiCredentialKind = "schluessel" | "anmeldung" | "lokal";

type Definition = {
  id: AiAccessId;
  name: string;
  /** Variable in which the key belongs (as in the hoster). */
  env: string;
  /** Other variables that count as "connected" on the hoster. */
  envAuch?: string[];
  /** How to recognize a real key (only indication of obvious error). */
  muster?: RegExp;
  /** Where you get a key. */
  schluesselUrl: string;
};

export const AI_DEFINITIONS: Definition[] = [
  { id: "openai", name: "OpenAI", env: "AI_INTEGRATIONS_OPENAI_API_KEY", muster: /^sk-(?!ant-|or-)/, schluesselUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", env: "ANTHROPIC_API_KEY", muster: /^sk-ant-/, schluesselUrl: "https://platform.claude.com/keys/api-keys" },
  { id: "google", name: "Google (Gemini)", env: "GEMINI_API_KEY", envAuch: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"], muster: /^AIza/, schluesselUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", name: "OpenRouter", env: "OPENROUTER_API_KEY", muster: /^sk-or-/, schluesselUrl: "https://openrouter.ai/keys" },
  { id: "endpunkt", name: "Eigener Endpunkt", env: "LUKAS_LOCAL_API_KEY", schluesselUrl: "" },
];

/** OpenAI-compatible providers and local servers as templates for "own endpoint". */
export const END_POINT_TEMPLATES: Array<{ id: string; name: string; basisUrl: string; schluessel: boolean; lokal?: boolean; schluesselUrl?: string }> = [
  { id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", schluessel: false, lokal: true },
  { id: "lmstudio", name: "LM Studio", basisUrl: "http://127.0.0.1:1234/v1", schluessel: false, lokal: true },
  { id: "llamacpp", name: "llama.cpp", basisUrl: "http://127.0.0.1:8080/v1", schluessel: false, lokal: true },
  { id: "vllm", name: "vLLM", basisUrl: "http://127.0.0.1:8000/v1", schluessel: false, lokal: true },
  { id: "jan", name: "Jan", basisUrl: "http://127.0.0.1:1337/v1", schluessel: false, lokal: true },
  { id: "xai", name: "xAI (Grok)", basisUrl: "https://api.x.ai/v1", schluessel: true, schluesselUrl: "https://console.x.ai" },
  { id: "deepseek", name: "DeepSeek", basisUrl: "https://api.deepseek.com/v1", schluessel: true, schluesselUrl: "https://platform.deepseek.com/api_keys" },
  { id: "mistral", name: "Mistral", basisUrl: "https://api.mistral.ai/v1", schluessel: true, schluesselUrl: "https://console.mistral.ai/api-keys" },
  { id: "groq", name: "Groq", basisUrl: "https://api.groq.com/openai/v1", schluessel: true, schluesselUrl: "https://console.groq.com/keys" },
  { id: "zai", name: "Z.AI (GLM)", basisUrl: "https://api.z.ai/api/paas/v4", schluessel: true, schluesselUrl: "https://z.ai/manage-apikey/apikey-list" },
  { id: "moonshot", name: "Moonshot (Kimi)", basisUrl: "https://api.moonshot.ai/v1", schluessel: true, schluesselUrl: "https://platform.moonshot.ai/console/api-keys" },
  { id: "together", name: "Together AI", basisUrl: "https://api.together.xyz/v1", schluessel: true, schluesselUrl: "https://api.together.ai/settings/api-keys" },
  { id: "fireworks", name: "Fireworks", basisUrl: "https://api.fireworks.ai/inference/v1", schluessel: true, schluesselUrl: "https://fireworks.ai/account/api-keys" },
];

const PLACEHOLDER = new Set(["*", "**", "***", "changeme", "your_api_key", "your_api_key_here", "your-api-key", "placeholder", "example", "dummy", "null", "none", "test"]);

/** Empty, placeholder or obviously cut off? Not checking at all. */
export function isPlaceholder(value: string): boolean {
  const w = value.trim().toLowerCase();
  if (w.length < 8 || PLACEHOLDER.has(w)) return true;
  if (w.startsWith("your_") && w.endsWith("_here")) return true;
  for (const p of ["sk-", "sk-ant-", "sk-or-", "aiza"]) {
    if (w.startsWith(p) && /^x+$/.test(w.slice(p.length).replace(/[-_]/g, ""))) return true;
  }
  return /^[x*•.\-_ ]+$/.test(w);
}

/** Recognizes a key that obviously belongs to another provider. */
export function wrongProvider(id: AiAccessId, value: string): AiAccessId | null {
  const w = value.trim();
  if (id === "endpunkt") return null;
  for (const d of AI_DEFINITIONS) {
    if (d.id === id || !d.muster || d.id === "endpunkt") continue;
    if (d.muster.test(w) && !(AI_DEFINITIONS.find((x) => x.id === id)?.muster?.test(w))) return d.id;
  }
  return null;
}

/** Only the last four signs — enough to recognize, too little to abuse. */
export function mask(value: string): string {
  const w = value.trim();
  return w.length <= 8 ? "••••" : `••••${w.slice(-4)}`;
}

/* - - -- - Checking against the provider - */

const CHECK_TIMEOUT = 10_000;

async function checkResponse(res: Response) {
  if (res.ok) return;
  const message = (await res.text().catch(() => "")).slice(0, 2048);
  throw new Error(providerHelp({ status: res.status, message }) ?? localizedCopy.modelsRetrieveProviderRespondsHttp(String(res.status)));
}

async function modelsRetrieve(url: string, headers: Record<string, string>, request: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<number> {
  const res = await request(url, { headers, redirect: "error", signal: AbortSignal.timeout(CHECK_TIMEOUT) });
  await checkResponse(res);
  const data = (await res.json().catch(() => ({}))) as { data?: unknown[]; models?: unknown[] };
  const models = data.data ?? data.models;
  if (!Array.isArray(models) || !models.length) throw new Error(providerHelp({ code: "empty_catalog" }));
  return models.length;
}

function basis(url: string): string {
  let base = url.trim();
  while (base.endsWith("/")) base = base.slice(0, -1);
  return base;
}

/** Host, optional port and a plain path. A base address has no login, query or fragment. */
const ENDPOINT = /^https?:\/\/(?:\[[0-9a-f:.]{2,45}\]|[a-z0-9._-]{1,253})(?::[0-9]{1,5})?(?:\/[a-z0-9._~%:@+=,-]{1,128}){0,12}$/i;
function endpointAddress(value: string): string {
  let address = "";
  try { address = basis(new URL(value.trim()).href); } catch { /* reported below */ }
  if (!ENDPOINT.test(address)) throw new CredentialError(localizedCopy.connectAiPleaseProvideFullAddressE);
  return address;
}

function assertSetupProvider(id: AiAccessId, base?: string) {
  const mode = inferenceMode();
  if (mode === "invalid" || (mode === "europe" && id !== "openrouter") ||
      (mode === "local" && (id !== "endpunkt" || !base || !loopbackEndpoint(base)))) {
    throw new CredentialError(modelRoutePolicyMessages.deniedCheckRouteModelPolicyRefusesRoute);
  }
}

/** Check an access without storing it. Provides the number of models. */
export async function checkAccess(id: AiAccessId, keyValue: string | undefined, basisUrl?: string): Promise<number> {
  assertSetupProvider(id, basisUrl);
  const key = keyValue?.trim() ?? "";
  try {
    if (id === "openai") return await modelsRetrieve(`${basis(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "https://api.openai.com/v1")}/models`, { Authorization: `Bearer ${key}` });
    if (id === "anthropic") return await modelsRetrieve("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": key, "anthropic-version": "2023-06-01" });
    if (id === "google") return await modelsRetrieve("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    if (id === "openrouter") {
      // /models is public on OpenRouter — the key is checked on /key.
      const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(CHECK_TIMEOUT) });
      await checkResponse(res);
      return await modelsRetrieve((inferenceMode() === "europe" ? EUROPE_API : "https://openrouter.ai/api/v1") + "/models", {});
    }
    if (!basisUrl) throw new Error(localizedCopy.checkAccessAddressEndpointMissing);
    return await modelsRetrieve(`${endpointAddress(basisUrl)}/models`, key ? { Authorization: `Bearer ${key}` } : {}, operatorFetch);
  } catch (err) {
    if (err instanceof TypeError || (err instanceof Error && err.name === "TimeoutError")) throw new Error(providerHelp({ status: 503 }));
    if (err instanceof Error && /timeout|aborted/i.test(err.name + err.message)) throw new Error(localizedCopy.checkAccessNoResponseProviderTimeout);
    throw err;
  }
}

/* - - -- - Applying to the term - */

/*
 * What was already in the environment at launch, the hoster set — that remains untouched. Everything
 * that this file sets itself, it remembers, so that "Disappear" removes exactly that and nothing
 * else.
 */
const VARIABLES = ["AI_INTEGRATIONS_OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY", "LUKAS_LOCAL_BASE_URL", "LUKAS_LOCAL_API_KEY"];
const fromHoster = new Set(VARIABLES.filter((n) => process.env[n]?.trim()));
const fromUns = new Set<string>();

function setForAgent(name: string, value: string | null | undefined): void {
  if (fromHoster.has(name)) return;
  if (value) { process.env[name] = value; fromUns.add(name); }
  else if (fromUns.has(name)) { delete process.env[name]; fromUns.delete(name); }
}

type Line = typeof aiCredentialsTable.$inferSelect;
let lines: Line[] = [];

function apply(z: Line[]): void {
  const after = new Map(z.map((r) => [r.id, r]));
  const clear = (r?: Line) => {
    if (!r?.geheim) return null;
    try { return decrypt(r.geheim); }
    catch (err) { logger.warn({ anbieter: r.id, err: err instanceof Error ? err.message : "?" }, "AI access not decryptable"); return null; }
  };
  setForAgent("AI_INTEGRATIONS_OPENAI_API_KEY", clear(after.get("openai")));
  setForAgent("ANTHROPIC_API_KEY", clear(after.get("anthropic")));
  setForAgent("GEMINI_API_KEY", clear(after.get("google")));
  setForAgent("OPENROUTER_API_KEY", clear(after.get("openrouter")));
  const e = after.get("endpunkt");
  setForAgent("LUKAS_LOCAL_BASE_URL", e?.basisUrl ?? null);
  setForAgent("LUKAS_LOCAL_API_KEY", clear(e));
}

export async function loadAiCredentials(): Promise<void> {
  try {
    lines = await db.select().from(aiCredentialsTable);
    apply(lines);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "?" }, "AI access not readable");
  }
}

export type CredentialStatus = {
  id: AiAccessId;
  name: string;
  verbunden: boolean;
  /** hoster = variable at the hoster, dashboard = connected here */
  quelle: "hoster" | "dashboard" | null;
  art?: AiCredentialKind;
  hinweis?: string;
  basisUrl?: string | null;
  bezeichnung?: string | null;
  schluesselUrl: string;
};

export function aiCredentialsOverview(): { zugaenge: CredentialStatus[]; vorlagen: typeof END_POINT_TEMPLATES; tresor: boolean } {
  const credentials = AI_DEFINITIONS.map((d): CredentialStatus => {
    const hoster = [d.env, ...(d.envAuch ?? []), ...(d.id === "endpunkt" ? ["LUKAS_LOCAL_BASE_URL"] : [])].some((n) => fromHoster.has(n));
    const z = lines.find((r) => r.id === d.id);
    let hint: string | undefined;
    if (z?.geheim) { try { hint = mask(decrypt(z.geheim)); } catch { hint = localizedCopy.credentialsAiCredentialsNotLegible; } }
    return {
      id: d.id, name: d.id === "endpunkt" && z?.bezeichnung ? z.bezeichnung : d.name,
      verbunden: hoster || !!z,
      quelle: hoster ? "hoster" : z ? "dashboard" : null,
      art: z?.art as AiCredentialKind | undefined,
      hinweis: hint, basisUrl: z?.basisUrl ?? null, bezeichnung: z?.bezeichnung ?? null,
      schluesselUrl: d.schluesselUrl,
    };
  });
  return { zugaenge: credentials, vorlagen: END_POINT_TEMPLATES, tresor: vaultReady() };
}

export class CredentialError extends Error {}

/**
 * Check, lock, store, apply. throws access errors with a message that you can show to the operator
 * (never with the key in it).
 */
export async function connectAi(input: { id: string; schluessel?: unknown; basisUrl?: unknown; bezeichnung?: unknown; art?: AiCredentialKind }): Promise<{ modelle: number }> {
  const def = AI_DEFINITIONS.find((d) => d.id === input.id);
  if (!def) throw new CredentialError("Unbekannter Anbieter.");
  const keyValue = typeof input.schluessel === "string" ? input.schluessel.trim() : "";
  const basisUrl = typeof input.basisUrl === "string" ? input.basisUrl.trim() : "";
  const nameValue = typeof input.bezeichnung === "string" ? input.bezeichnung.trim().slice(0, 60) : "";
  if ([def.env, ...(def.envAuch ?? [])].some((n) => fromHoster.has(n))) {
    throw new CredentialError(localizedCopy.connectAiAlreadyStoredHoster(`${def.name}`, `${def.env}`));
  }

  if (def.id === "endpunkt") {
    let url: URL;
    try { url = new URL(basisUrl); } catch { throw new CredentialError(localizedCopy.connectAiPleaseProvideFullAddressE); }
    if (!/^https?:$/.test(url.protocol)) throw new CredentialError(localizedCopy.connectAiOnlyHttpHttpsAddresses);
    if (keyValue && isPlaceholder(keyValue)) throw new CredentialError(localizedCopy.connectAiLooksLikePlaceholderNotReal);
  } else {
    if (!keyValue) throw new CredentialError(localizedCopy.connectAiPleaseInsertKey);
    if (isPlaceholder(keyValue)) throw new CredentialError(localizedCopy.connectAiLooksLikePlaceholderNotReal);
    const other = wrongProvider(def.id, keyValue);
    if (other) throw new CredentialError(localizedCopy.connectAiThatSKeyNot(`${AI_DEFINITIONS.find((d) => d.id === other)!.name}`, `${def.name}`));
  }
  if ((keyValue || def.id !== "endpunkt") && !vaultReady()) {
    throw new CredentialError(localizedCopy.connectAiKeysCanOnlySavedWhen);
  }

  let modelsValue: number;
  try { modelsValue = await checkAccess(def.id, keyValue || undefined, basisUrl || undefined); }
  catch (err) { throw new CredentialError(err instanceof Error ? err.message : localizedCopy.connectAiTestFailed); }

  const valuesValue = {
    art: input.art ?? (def.id === "endpunkt" && !keyValue ? "lokal" : "schluessel"),
    geheim: keyValue ? encrypt(keyValue) : null,
    basisUrl: def.id === "endpunkt" ? basis(basisUrl) : null,
    bezeichnung: nameValue || null,
    updatedAt: new Date(),
  };
  await db.insert(aiCredentialsTable).values({ id: def.id, ...valuesValue })
    .onConflictDoUpdate({ target: aiCredentialsTable.id, set: valuesValue });
  logger.info({ anbieter: def.id, art: valuesValue.art, modelle: modelsValue }, "AI access linked");
  await loadAiCredentials();
  return { modelle: modelsValue };
}

export async function disconnectAi(id: string): Promise<boolean> {
  if (!AI_DEFINITIONS.some((d) => d.id === id)) return false;
  const deleted = await db.delete(aiCredentialsTable).where(eq(aiCredentialsTable.id, id)).returning();
  await loadAiCredentials();
  return deleted.length > 0;
}

/* - - -- - --- Search for local servers - */

/** Asks for the usual local addresses (fixed, no external input). */
export async function searchLocal(): Promise<Array<{ id: string; name: string; basisUrl: string; modelle: string[] }>> {
  const candidates = END_POINT_TEMPLATES.filter((v) => v.lokal);
  const results = await Promise.all(candidates.map(async (v) => {
    try {
      const res = await fetch(`${v.basisUrl}/models`, { redirect: "error", signal: AbortSignal.timeout(1500) });
      if (!res.ok) return null;
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      return { id: v.id, name: v.name, basisUrl: v.basisUrl, modelle: (data.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 50) };
    } catch { return null; }
  }));
  return results.filter((e): e is NonNullable<typeof e> => !!e);
}

/* - - - Sign up with OpenRouter (OAuth PKCE) - -- - */

/*
 * Execution (https://openrouter.ai/docs/guides/overview/auth/oauth): The surface creates the
 * Verifier and Challenge, opens openrouter.ais/auth and gets a code back. Here, it is exchanged for
 * a key belonging to the operator and revocable in his OpenRouter account.
 */
export async function openRouterLogin(code: unknown, verifier: unknown): Promise<{ modelle: number }> {
  if (typeof code !== "string" || !/^[\w-]{8,512}$/.test(code)) throw new CredentialError(localizedCopy.openrouterLoginInvalidDeclarationCode);
  if (typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) throw new CredentialError(localizedCopy.openrouterLoginInvalidRegistrationVerifier);
  if (!vaultReady()) throw new CredentialError(localizedCopy.openrouterLoginSignUpPossibleSoonHoster);
  assertSetupProvider("openrouter");
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new CredentialError(localizedCopy.resOpenrouterLoginOpenRouterNotAccessible); });
  if (res.status === 403) throw new CredentialError(localizedCopy.openrouterLoginOpenRouterHasRejectedCode);
  if (!res.ok) throw new CredentialError(`OpenRouter-Anmeldung fehlgeschlagen (HTTP ${res.status}).`);
  const key = String(((await res.json().catch(() => ({}))) as { key?: unknown }).key ?? "").trim();
  if (!key) throw new CredentialError(localizedCopy.openrouterLoginOpenRouterDidNotProvide);
  return connectAi({ id: "openrouter", schluessel: key, art: "anmeldung" });
}

// Preserve the existing module API for consumers.
export type { AiAccessId as KiZugangId };
export type { AiCredentialKind as KiArt };
export { AI_DEFINITIONS as KI_DEFINITIONEN };
export { END_POINT_TEMPLATES as ENDPUNKT_VORLAGEN };
export { isPlaceholder as istPlatzhalter };
export { wrongProvider as falscherAnbieter };
export { mask as maskiere };
export { checkAccess as pruefeZugang };
export { loadAiCredentials as ladeKiZugaenge };
export type { CredentialStatus as ZugangStand };
export { aiCredentialsOverview as kiZugaengeUebersicht };
export { connectAi as verbindeKi };
export { disconnectAi as trenneKi };
export { searchLocal as sucheLokal };
export { openRouterLogin as openrouterAnmeldung };

export { CredentialError as ZugangsFehler };
