// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Request, Response } from "express";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { classifyOutboundData } from "../../../lib/lukas-core/src/agent/outbound-data.mjs";
import { emergencyStopActive } from "./lib/emergency-stop-state";
import { logger } from "./lib/logger";
import { sameToken } from "./middlewares/safeguards";

/*
 * OpenAI gives free tokens every day for requests it may learn from. This door is for exactly that work
 * and for nothing else: invented test tasks, public code, texts meant for everybody. It has a key and a
 * token of its own. No chat, mail, call or job of Lukas knows it, and a check holds that in the code.
 * Terms: https://help.openai.com/en/articles/10306912
 */

/** What may go through. It is part of the address, so that every caller has to say it. */
const WORK = ["test", "code", "marketing", "everyone"];

/** Tokens a day that OpenAI does not charge for, and the part of it that is used here. */
const POTS = { large: 1_000_000, small: 10_000_000 };
const PART = 0.9;
/** Names exactly as OpenAI lists them. Another name, also a dated one, would be billed. */
const MODELS: Record<string, keyof typeof POTS> = {
  "gpt-6.1-sol": "large", "gpt-6-astra": "large", "gpt-6-sol": "large", "gpt-6-luna": "large", "gpt-5.6-sol": "large",
  "gpt-5.6-terra": "small", "gpt-5.6-luna": "small", "gpt-5.4-mini-2026-03-17": "small", "gpt-5.4-nano-2026-03-17": "small",
};
const LONGEST = 32_000;
/** Requests a minute, for a caller that has run wild. */
const A_MINUTE = 300;
/** What OpenAI adds to a request by itself. */
const OVERHEAD = 1_000;

/** Everything else could cost money, keep something or bring in text that is not counted here. */
const FIELDS = new Set(["model", "input", "instructions", "max_output_tokens", "reasoning", "text", "stream", "store", "include", "truncation",
  "temperature", "top_p", "tools", "tool_choice", "parallel_tool_calls", "prompt_cache_key", "prompt_cache_options", "metadata"]);
const ITEMS = new Set(["message", "reasoning", "function_call", "function_call_output"]);
const PARTS = new Set(["input_text", "output_text", "refusal"]);

type Database = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** Why a request cannot go through, or nothing. */
function objection(body: any, tools: boolean): string | undefined {
  // The parser lets only objects and lists through, and nothing when the request is not JSON.
  if (!body || Array.isArray(body)) return "The request must be a JSON object.";
  const unknown = Object.keys(body).find((name) => !FIELDS.has(name));
  if (unknown) return `"${unknown.slice(0, 40)}" is not allowed here.`;
  if (typeof body.model !== "string" || !Object.hasOwn(MODELS, body.model)) return "This model has no free tokens.";
  if (body.max_output_tokens !== undefined && !(Number.isInteger(body.max_output_tokens) && body.max_output_tokens > 0)) return "max_output_tokens must be a whole number.";
  if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.some((tool: any) => tool?.type !== "function"))) return "Only functions of the caller are allowed as tools.";
  if (body.tools?.length && !tools) return "Tools are switched off here, because OpenAI does not promise free tokens for them.";
  if (typeof body.input !== "string" && !Array.isArray(body.input)) return "input is missing.";
  if (Array.isArray(body.input)) for (const item of body.input) {
    if (!item || typeof item !== "object" || !ITEMS.has(item.type ?? "message")) return "Only text is allowed.";
    for (const list of [item.content, item.output]) {
      if (Array.isArray(list) && list.some((part: any) => !PARTS.has(part?.type) && !(item.type === "reasoning" && part?.type === "reasoning_text"))) return "Only text is allowed.";
    }
  }
  if (classifyOutboundData(body) !== "ordinary") return "This looks like a password, a key or payment data. It must not go here.";
  return undefined;
}

/** Tokens of the finished answer. OpenAI sends them once, at the end. */
function tokensUsed(text: string, stream: boolean): number | undefined {
  const read = (raw: string) => {
    try {
      const value = JSON.parse(raw), total = (value.response ?? value).usage?.total_tokens;
      return Number.isSafeInteger(total) && total >= 0 ? total as number : undefined;
    } catch { return undefined; }
  };
  if (!stream) return read(text);
  return text.split("\n").filter((line) => line.startsWith("data:")).map((line) => read(line.slice(5))).filter((total) => total !== undefined).at(-1);
}

export function freePot(db: Database, send: typeof fetch = fetch) {
  const door = express.Router();
  const refuse = (res: Response, status: number, message: string) => { res.status(status).json({ error: { message, type: "free_pot" } }); };

  // Only who has the token gets this far, so there is one count for all.
  const pace = rateLimit({ windowMs: 60_000, limit: A_MINUTE, keyGenerator: () => "caller", standardHeaders: true, legacyHeaders: false,
    handler: (_req, res) => refuse(res, 429, "Too many requests. Go on in a minute.") });

  door.use("/free/:work/v1", (req: Request, res, next) => {
    res.set("Cache-Control", "no-store");
    const key = process.env.LUKAS_FREE_POT_KEY?.trim(), token = process.env.LUKAS_FREE_POT_TOKEN?.trim();
    // The key of the private project here would hand everything said to Lukas over for training.
    const mixedUp = !!key && key === process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() || !!token && token === process.env.LUKAS_API_TOKEN?.trim();
    if (mixedUp) logger.error("The free pot needs a key and a token of its own. It stays closed");
    if (!key || !token || token.length < 32 || mixedUp || !WORK.includes(String(req.params.work))) return refuse(res, 404, "Not found");
    if (!sameToken(req.headers.authorization?.replace(/^Bearer /, ""), token)) return refuse(res, 401, "Unauthorized");
    next();
  });

  door.get("/free/:work/v1/usage", pace, async (_req, res) => {
    const { rows } = await db.query("SELECT pot, tokens::float8 AS tokens FROM lukas_free_tokens WHERE day=(now() AT TIME ZONE 'UTC')::date");
    res.json({ pots: Object.entries(POTS).map(([pot, size]) => {
      const used = rows.find((row) => row.pot === pot)?.tokens ?? 0, total = size * PART;
      return { pot, used, total, left: Math.max(0, total - used), models: Object.keys(MODELS).filter((model) => MODELS[model] === pot) };
    }) });
  });

  door.post("/free/:work/v1/responses", pace, express.json({ limit: "1mb" }), async (req, res) => {
    if (emergencyStopActive()) return refuse(res, 503, "The emergency stop is on.");
    const wrong = objection(req.body, process.env.LUKAS_FREE_POT_TOOLS === "on");
    if (wrong) return refuse(res, 400, wrong);
    const body = { ...req.body, store: false, max_output_tokens: Math.min(req.body.max_output_tokens ?? 8_000, LONGEST) };
    const pot = MODELS[body.model]!, limit = POTS[pot] * PART;
    // A token has at least one byte. So this is more than the request can ever use, and the whole
    // request stays below the limit. OpenAI bills all of a request that goes over it.
    const most = Buffer.byteLength(JSON.stringify(body)) + body.max_output_tokens + OVERHEAD;
    const { rows: [taken] } = most > limit ? { rows: [] } : await db.query(
      `INSERT INTO lukas_free_tokens AS t (day, pot, tokens) VALUES ((now() AT TIME ZONE 'UTC')::date, $1, $2)
       ON CONFLICT (day, pot) DO UPDATE SET tokens = t.tokens + $2 WHERE t.tokens + $2 <= $3 RETURNING day::text`, [pot, most, limit]);
    if (!taken) return refuse(res, 429, "The free tokens for today are used up. They come back at midnight UTC.");
    /** Until this runs the most counts, also after a crash. */
    const settle = async (tokens: number) => {
      await db.query("UPDATE lukas_free_tokens SET tokens = greatest(0, tokens - $3 + $4) WHERE day=$1 AND pot=$2", [taken.day, pot, most, tokens]);
      // Ended on another day than it began: OpenAI may count it there.
      if (tokens) await db.query(
        `INSERT INTO lukas_free_tokens AS t (day, pot, tokens) SELECT today, $2, $3 FROM (SELECT (now() AT TIME ZONE 'UTC')::date AS today) d WHERE today > $1
         ON CONFLICT (day, pot) DO UPDATE SET tokens = t.tokens + $3`, [taken.day, pot, tokens]);
    };

    const gone = new AbortController();
    res.once("close", () => gone.abort());
    try {
      const answer = await send("https://api.openai.com/v1/responses", {
        method: "POST", redirect: "error", signal: AbortSignal.any([gone.signal, AbortSignal.timeout(600_000)]), body: JSON.stringify(body),
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env.LUKAS_FREE_POT_KEY!.trim()}` },
      });
      res.status(answer.status).type(answer.headers.get("content-type") ?? "text/plain");
      const decoder = new TextDecoder();
      let text = "";
      for await (const piece of answer.body ?? []) { text += decoder.decode(piece, { stream: true }); res.write(piece); }
      const tokens = answer.ok ? tokensUsed(text, body.stream === true) : answer.status < 500 ? 0 : undefined;
      if (tokens !== undefined) await settle(tokens);
      logger.info({ work: req.params.work, model: body.model, status: answer.status, tokens: tokens ?? most }, "Free pot");
      res.end();
    } catch (error) {
      // Nobody knows whether OpenAI has counted it. So the most stays.
      logger.warn({ work: req.params.work, model: body.model, error: (error as Error)?.name }, "Free pot: no answer");
      if (res.headersSent) res.destroy(); else refuse(res, 502, "OpenAI could not be reached.");
    }
  });
  return door;
}
