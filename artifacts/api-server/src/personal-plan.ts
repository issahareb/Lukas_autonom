// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import express, { type RequestHandler } from "express";
import { withPersonalPlan } from "@workspace/lukas-core/model/plan-scope";
import { checkRoute } from "@workspace/lukas-core/model/route-policy";
import { classifyOutboundData } from "../../../lib/lukas-core/src/agent/outbound-data.mjs";
import { sameToken } from "./middlewares/safeguards";
import { backgroundPaused } from "./lib/background-pause";
import { GrantError, planOAuth, type PlanGrant } from "./lib/plan-oauth";
import { PlanResponseError, planResponse } from "./lib/plan-responses";

type Job = {
  id: string; model: string; started: number; ended?: number; text?: string;
  state: "running" | "done" | "cancelled" | "blocked" | "limit" | "expired" | "failed" | "interrupted";
  steps: number; calls: number; inputTokens: number; outputTokens: number; unmeasured: number;
};
type Active = { job: Job; controller: AbortController };
type Grant = Pick<PlanGrant, "session" | "account" | "models" | "access" | "close" | "closed">;
type Dependencies = {
  login: { authorize(redirect: unknown): Promise<{url: string}>; connect(callback: unknown): Promise<Grant>; cancel(): void };
  allowed(): Promise<boolean>;
  paused(): boolean;
  turn: typeof import("./lib/lukas-brain").runLukasTurn;
  transport: typeof fetch;
};

export function exclusiveInstallation(env = process.env) {
  const key = env.LUKAS_PERSONAL_PLAN_KEY, token = env.LUKAS_API_TOKEN?.trim();
  return env.LUKAS_PERSONAL_PLAN === "exclusive" && !!token && !!key &&
    /^[a-f0-9]{64}$/.test(key) && !sameToken(key, token) &&
    !env.LUKAS_ISOLATED_WORKSPACE && !env.LUKAS_CLOUD_OWNERS &&
    !env.LUKAS_CLOUD_GRANTS && !env.LUKAS_CLOUD_DATABASE_URL &&
    !env.LUKAS_CLOUD_SESSION_SECRET && !env.LUKAS_ENTERPRISE &&
    env.LUKAS_SENSITIVE_PROFILE !== "broker";
}

function dependencies(): Dependencies {
  return {
    login: planOAuth(),
    paused: () => !exclusiveInstallation() || backgroundPaused(),
    async allowed() {
      const { loadEmergencyStop } = await import("./lib/emergency-stop");
      if ((await loadEmergencyStop()).aktiv || backgroundPaused()) return false;
      const { checkDailyBudget } = await import("./lib/daily-budget");
      return (await checkDailyBudget()).weiter;
    },
    async turn(options) {
      const { runLukasTurn } = await import("./lib/lukas-brain");
      return runLukasTurn(options);
    },
    transport: fetch,
  };
}

function ordinary(text: unknown, limit: number): text is string {
  return typeof text === "string" && !!text.trim() && !text.includes("\0") &&
    Buffer.byteLength(text) <= limit && classifyOutboundData(text) === "ordinary";
}

// Only an explicitly attached, locally re-encoded JPEG. Never load a remote
// URL or take an attachment ID from a separate conversation or installation.
function photo(value: unknown): string | undefined {
  if (value === undefined) return;
  const prefix = "data:image/jpeg;base64,";
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > prefix.length + 2_000_000)
    throw new GrantError("invalid");
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 12 || bytes.length > 1_500_000 || bytes.toString("base64") !== encoded ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9)
    throw new GrantError("invalid");
  return value;
}

function finish(active: Active, state: Exclude<Job["state"], "running">, text?: string) {
  if (active.job.state !== "running") return;
  active.job.state = state;
  active.job.ended = Date.now();
  if (state === "done") active.job.text = text;
  active.controller.abort();
}

function failure(error: unknown) {
  if (error instanceof GrantError || error instanceof PlanResponseError) {
    switch (error.reason) {
      case "limit": case "expired": case "interrupted": return error.reason;
      case "policy": case "unsupported": return "blocked";
    }
  }
  return "failed";
}

// One process, one owner. No queue accessible to email, webhooks, other
// workspaces or tools. Never bind this lifetime to an HTTP request or socket.
export function personalPlanSession(deps: Dependencies = dependencies()) {
  let grant: Grant | undefined;
  let latest: Job | undefined;
  let active: Active | undefined;
  let mutating = false;
  let revocationUnconfirmed = false;
  const used = new Set<string>();
  const status = () => ({
    connected: !!grant, account: grant?.account, session: grant?.session,
    models: grant ? [...grant.models] : [], job: latest && { ...latest }, revocationUnconfirmed,
  });

  async function execute(owner: Grant, work: Active, prompt: string, image?: string) {
    const { job, controller } = work;
    const signal = controller.signal;
    const stillAllowed = () => active === work && owner === grant && !deps.paused();
    const check = async () => {
      signal.throwIfAborted();
      try {
        checkRoute({ provider: "openai", model: job.model }, "chat");
        if (!stillAllowed() || !(await deps.allowed()) || !stillAllowed()) throw new GrantError("policy");
      } catch {
        finish(work, "blocked");
        throw new GrantError("policy");
      }
      signal.throwIfAborted();
    };
    const watch = setInterval(() => {
      if (!stillAllowed()) finish(work, "blocked");
    }, 1000);
    watch.unref();
    try {
      await check();
      const text = await withPersonalPlan({
        model: job.model, signal, check,
        async invoke(input) {
          try {
            const access = await owner.access();
            await check();
            const attempt = AbortSignal.any([signal, AbortSignal.timeout(300_000)]);
            const result = await planResponse(input, { access, model: job.model, signal: attempt }, async (url, init) => {
              signal.throwIfAborted();
              init?.signal?.throwIfAborted();
              job.calls++;
              job.unmeasured++;
              return deps.transport(url, init);
            });
            if (result.usage?.measured) {
              job.unmeasured--;
              job.inputTokens += result.usage.rein;
              job.outputTokens += result.usage.raus;
            }
            return result;
          } catch (error) {
            // An optional helper or subagent can catch a model error. Make it
            // terminal for the entire job before handing control back to it.
            finish(work, failure(error));
            throw error;
          }
        },
      }, () => deps.turn({
        quelle: "chat", userText: prompt, history: [{ role: "user", content: image ? [
          { type: "text", text: prompt }, { type: "image_url", image_url: { url: image, detail: "auto" } },
        ] : prompt }],
        progressKey: "personal-plan:" + job.id, signal,
        systemPromptExtra: "Ein einzelner freigegebener Hintergrundauftrag des Inhabers. " +
          "Nutze bei Bedarf Lukas-Werkzeuge, Gedächtnis und Unteragenten. " +
          "Keine Folgeaufträge oder Anbieterwechsel. Benenne ausstehende Freigaben als offen.",
        onToolStep: async () => { if (!signal.aborted) job.steps++; },
      }));
      signal.throwIfAborted();
      if (!stillAllowed() || !ordinary(text, 1_048_576)) finish(work, "blocked");
      else finish(work, "done", text);
    } catch (error) {
      finish(work, failure(error));
    } finally {
      clearInterval(watch);
      if ((owner.closed || job.state === "expired") && grant === owner) {
        grant = undefined;
        revocationUnconfirmed = !await owner.close().catch(() => false);
      }
      if (active === work) active = undefined;
    }
  }

  return async (op: string, body: Record<string, unknown>) => {
    if (op === "status") return status();
    if (op === "cancel") {
      if (!latest || body.id !== latest.id) throw new GrantError("conflict");
      if (active) finish(active, "cancelled");
      return status();
    }
    if (mutating) throw new GrantError("conflict");
    if (op === "disconnect") {
      if (body.session !== (grant?.session ?? null) || body.previous !== (latest?.id ?? null))
        throw new GrantError("conflict");
      mutating = true;
      try {
        const previous = grant;
        grant = undefined;
        if (active) finish(active, "cancelled");
        latest = undefined;
        deps.login.cancel();
        used.clear();
        if (previous) revocationUnconfirmed = !await previous.close().catch(() => false);
        return status();
      } finally { mutating = false; }
    }
    if (active) throw new GrantError("conflict");
    if (op === "authorize" || op === "exchange") {
      if (grant) throw new GrantError("conflict");
      mutating = true;
      try {
        if (op === "authorize") return await deps.login.authorize(body.redirect);
        grant = await deps.login.connect(body.callback);
        used.clear();
        revocationUnconfirmed = false;
        return status();
      } finally { mutating = false; }
    }
    if (op !== "submit") throw new GrantError("invalid");
    if (!grant) throw new GrantError("expired");
    const { id, model, prompt, background, previous, session } = body;
    if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) ||
        typeof model !== "string" || !ordinary(prompt, 32_000)) throw new GrantError("invalid");
    if (session !== grant.session || previous !== (latest?.id ?? null) || used.has(id) || id === previous)
      throw new GrantError("conflict");
    if (background !== true || deps.paused() || !grant.models.includes(model)) throw new GrantError("policy");
    const image = photo(body.image);
    // Reserve synchronously before the first await. Reconnecting clients must
    // read status, never re-submit a task when a response was lost.
    used.add(id);
    latest = { id, model, state: "running", started: Date.now(), steps: 0,
      calls: 0, unmeasured: 0, inputTokens: 0, outputTokens: 0 };
    active = { job: latest, controller: new AbortController() };
    const snapshot = status();
    const work = active;
    void execute(grant, work, prompt, image).catch(() => {
      finish(work, "failed");
      if (active === work) active = undefined;
    });
    return snapshot;
  };
}

const codes = { invalid: 400, expired: 401, policy: 412, limit: 429, conflict: 409, unavailable: 503 };

export function personalPlanHandler(session = personalPlanSession()): RequestHandler {
  const small = express.json({ limit: "32kb", strict: true, inflate: false });
  const submit = express.json({ limit: "2304kb", strict: true, inflate: false });
  return (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!exclusiveInstallation()) return void res.status(404).json({ error: "disabled" });
    if (!sameToken(req.get("X-Lukas-Plan-Owner"), process.env.LUKAS_PERSONAL_PLAN_KEY) ||
        !sameToken(req.get("Authorization"), "Bearer " + process.env.LUKAS_API_TOKEN?.trim()))
      return void res.status(403).json({ error: "forbidden" });
    const operation = req.params.operation;
    if (typeof operation !== "string" || !req.is("application/json") || req.originalUrl.includes("?"))
      return void res.status(400).json({ error: "invalid" });
    const parse = operation === "submit" ? submit : small;
    parse(req, res, (error?: unknown) => {
      if (error || !req.body || typeof req.body !== "object" || Array.isArray(req.body))
        return void res.status(400).json({ error: "invalid" });
      // Connection loss after acceptance means only the response was lost.
      void session(operation, req.body).then(data => {
        if (!res.destroyed && !res.writableEnded) res.json(data);
      }, err => {
        if (res.destroyed || res.writableEnded) return;
        const reason = err instanceof GrantError ? err.reason : "unavailable";
        res.status(codes[reason]).json({ error: reason });
      });
    });
  };
}
