// SPDX-License-Identifier: AGPL-3.0-only
import { localBaseUrl, providerAvailable } from "@workspace/lukas-core/model/model-router";
import type { Config } from "./config";
import type { Db } from "./db";

// Use public names only. Never return addresses of private hosts or credentials.
// Increment the policy revision if a processor, routing agreement or disclosed use changes.
export function recipients(config: Config) {
  const result: { id: string; name: string; verbunden: true }[] = [];
  function add(id: string, name: string) { result.push({ id, name, verbunden: true }); }
  if (process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() && providerAvailable("openai")) add("openai", "OpenAI");
  if (providerAvailable("anthropic")) add("anthropic", "Anthropic");
  if (providerAvailable("google")) add("google", "Google");
  if (config.store) {
    add("cloud-v1", "Hareb Digital");
    if (config.braveKey) add("search-brave", "Brave Search");
    if (config.computers) add("compute-railway", "Railway");
    // Operators must identify any additional model servers, including OpenRouter downstreams.
    if (localBaseUrl() || process.env.LUKAS_FAST_SERVERS?.trim() || process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim()) {
      if (!config.otherAI) throw Error("Set LUKAS_CLOUD_OTHER_AI to the reviewed public provider names");
      add("models-" + config.otherAI, config.otherAI);
    }
  }
  return result;
}
export function scope(config: Config) {
  return JSON.stringify(recipients(config).map(r => r.id).sort());
}
export async function allowed(db: Db, config: Config, account: string) {
  if (!config.store) return true;
  return !!(await db.query("SELECT 1 FROM accounts WHERE id=$1 AND ai_scope=$2 AND ai_allowed_at IS NOT NULL", [account, scope(config)])).rowCount;
}
