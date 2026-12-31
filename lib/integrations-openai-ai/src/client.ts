import OpenAI from "openai";
import { stoppableFetch } from "./fetch";

// Lazy initialization: The server should also be able to boot WITHOUT configured OpenAI key
// (healthchecks, widget statics, DB endpoints). Only the first real API call throws when the key is
// missing – the routes intercept it.
let _client: OpenAI | null = null;

function getClient(): OpenAI {
  if (_client) return _client;

  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "AI_INTEGRATIONS_OPENAI_API_KEY ist nicht gesetzt — Lukas kann ohne OpenAI-Key nicht denken. " +
        "(Key von platform.openai.com eintragen.)",
    );
  }

  // .trim() + Remove the lead/stroke at the edge: Provider UIs (Railway Variable Editor) sometimes
  // hang whitespace or a lead when they are saved -- otherwise this leads to an unguaranteed URL and
  // a naked 404 with no apparent cause.
  const rawBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim();
  const baseURL = rawBaseUrl
    ? rawBaseUrl.replace(/^["']+/, "").replace(/["'\s/]+$/, "")
    : "https://api.openai.com/v1";

  _client = new OpenAI({
    apiKey: apiKey.trim(), baseURL,
    fetch: (url, init) => stoppableFetch(url, { ...init, redirect: "error" }),
  });
  return _client;
}

// Proxy with identical export signature: `openai.chat.completions.create(...)` etc. work unchanged;
// is constructed only on first access.
export const openai: OpenAI = new Proxy({} as OpenAI, {
  get(_target, prop) {
    const client = getClient() as unknown as Record<string | symbol, unknown>;
    const value = client[prop];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(client) : value;
  },
});
