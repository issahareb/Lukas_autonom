// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { standalonePlanText } from "@workspace/lukas-core/agent/plan-routing";
import { checkRoute } from "@workspace/lukas-core/model/route-policy";
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { classifyOutboundData } from "../../../lib/lukas-core/src/agent/outbound-data.mjs";

// A dashboard bearer grants access to the installation, not to another
// browser's plan. Each tab also has a distinct, unlisted capability.
const secret = (n = 32) => randomBytes(n).toString("hex");
type Task = {
  id: string;
  model: string;
  prompt?: string;
  state:
    | "queued"
    | "running"
    | "done"
    | "cancelled"
    | "failed"
    | "limit"
    | "blocked"
    | "interrupted";
  text?: string;
  deadline: number;
};
type Session = {
  code?: string;
  device?: string;
  automatic?: string;
  models: string[];
  expires: number;
  last: number;
  used: Set<string>;
  task?: Task;
};
function routeAllowed(model: string) {
  try {
    checkRoute({ model, provider: "openai" }, "chat");
    return true;
  } catch {
    return false;
  }
}
async function allowed() {
  const { checkDailyBudget } = await import("./lib/daily-budget");
  if (!(await checkDailyBudget()).weiter) return false;
  const { loadEmergencyStop } = await import("./lib/emergency-stop");
  const { autoStartBlocked } = await import("./lib/emergency-stop-state");
  return !(await loadEmergencyStop()).aktiv && !autoStartBlocked();
}
function safeText(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    !value.includes("\0") &&
    Buffer.byteLength(value) <= limit &&
    classifyOutboundData(value) === "ordinary"
  );
}

export function planJobs(permitted = allowed, clock = Date.now) {
  const sessions = new Map<string, Session>();
  function expire(now: number) {
    for (const [key, s] of sessions) {
      const job = s.task;
      if (
        job &&
        (job.state === "queued" || job.state === "running") &&
        (now >= job.deadline || now - s.last > 45000)
      ) {
        delete job.prompt;
        job.state = "interrupted"; // Never reissue a lost request.
      }
      if (now >= s.expires) sessions.delete(key);
    }
  }
  setInterval(() => expire(clock()), 30000).unref();
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!process.env.LUKAS_API_TOKEN?.trim()) return void res.sendStatus(503);
    const op = req.path.split("/").at(-1);
    const { key, models, id, model, prompt, text, state } = req.body ?? {};
    const now = clock();
    expire(now);
    if (op === "start") {
      if (
        !["standard", "global", "restricted"].includes(
          process.env.LUKAS_MODEL_PRIVACY?.trim().toLowerCase() ?? "standard",
        )
      )
        return void res.sendStatus(412);
      if (sessions.size >= 64) return void res.sendStatus(429);
      const owner = secret(),
        code = secret(12);
      sessions.set(owner, {
        code,
        models: [],
        last: 0,
        expires: now + 300000,
        used: new Set(),
      });
      return void res.json({ key: owner, code });
    }
    if (!key || typeof key !== "string") return void res.sendStatus(403);
    const device = op === "claim" || op === "poll" || op === "finish";
    const s = device
      ? [...sessions.values()].find(
          (x) => (op === "claim" ? x.code : x.device) === key,
        )
      : sessions.get(key);
    if (!s) return void res.sendStatus(403);
    if (op === "claim") {
      if (
        !Array.isArray(models) ||
        !models.length ||
        models.length > 100 ||
        !models.every(
          (x) => typeof x === "string" && /^[\w.:-]{1,100}$/.test(x),
        )
      )
        return void res.sendStatus(400);
      delete s.code;
      s.models = [...new Set<string>(models)];
      s.last = now;
      s.expires = now + 3 * 3600000;
      s.device = secret();
      return void res.json({ key: s.device });
    }
    const job = s.task;
    if (op === "disconnect") {
      sessions.delete(key);
      return void res.json({});
    }
    if (op === "status") {
      return void res.json({
        online: !!s.device && now - s.last < 30000,
        models: s.models,
        automatic: s.automatic,
        remaining: 10 - s.used.size,
        job: job && {
          id: job.id,
          state: job.state,
          model: job.model,
          text: job.text,
        },
      });
    }
    if (
      op === "cancel" &&
      job &&
      id === job.id &&
      ["queued", "running"].includes(job.state)
    ) {
      job.state = "cancelled";
      delete job.prompt;
      return void res.json({});
    }
    if (op === "automatic") {
      if (model === null) delete s.automatic;
      else {
        if (
          !s.device ||
          now - s.last >= 30000 ||
          !s.models.includes(model) ||
          !routeAllowed(model) ||
          s.used.size >= 10 ||
          job?.state === "limit"
        )
          return void res.sendStatus(409);
        s.automatic = model;
      }
      return void res.json({ automatic: s.automatic ?? null });
    }
    if (op === "submit" || op === "dispatch") {
      // Separate endpoint so an older deployment cannot mistake an automatic
      // request for a manually reviewed task. Never replace an unseen result.
      if (
        op === "dispatch" &&
        (!s.automatic ||
          s.automatic !== model ||
          (job?.id ?? null) !== req.body.previous)
      )
        return void res.sendStatus(409);
      if (
        !s.device ||
        now - s.last >= 30000 ||
        s.used.size >= 10 ||
        s.used.has(id) ||
        (job && ["queued", "running", "limit"].includes(job.state))
      )
        return void res.sendStatus(409);
      if (
        typeof id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        !s.models.includes(model) ||
        !routeAllowed(model) ||
        !safeText(prompt, 32000) ||
        (op === "dispatch" && !standalonePlanText(prompt))
      )
        return void res.sendStatus(400);
      // Reserve synchronously before any await. The worker must check the
      // global stop before delivery, and while inference is in progress.
      s.used.add(id);
      s.task = {
        id,
        model,
        prompt,
        state: "queued",
        deadline: now + 90 * 60000,
      };
      return void res.json({ id });
    }
    if (op === "poll" || op === "finish") {
      s.last = now;
      if (!job || !["queued", "running"].includes(job.state))
        return void res.json({});
      const ok = await permitted().catch(() => false);
      expire(clock());
      if (
        s.task !== job ||
        ![...sessions.values()].includes(s) ||
        !["queued", "running"].includes(job.state)
      )
        return void res.json({});
      if (!ok || !routeAllowed(job.model)) {
        delete job.prompt;
        job.state = "blocked";
        return void res.json({});
      }
      if (op === "poll") {
        if (job.state === "queued") {
          if (id) return void res.json({});
          job.state = "running";
          const question = job.prompt;
          delete job.prompt;
          return void res.json({
            id: job.id,
            model: job.model,
            prompt: question,
          });
        }
        return void res.json(id === job.id ? { id } : {});
      }
      if (id !== job.id || job.state !== "running")
        return void res.sendStatus(409);
      if (state === "done" && safeText(text, 64000)) {
        job.text = text;
        job.state = "done";
      } else
        job.state =
          state === "limit"
            ? "limit"
            : state === "done"
              ? "blocked"
              : state === "interrupted"
                ? "interrupted"
                : "failed";
      return void res.json({ accepted: true });
    }
    res.sendStatus(400);
  };
}
