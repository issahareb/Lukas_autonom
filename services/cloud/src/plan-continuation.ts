// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express, Request } from "express";
import type { PlanQueue } from "./plan-queue";
import { digest } from "./secrets";
import { languageOf } from "./texts";

/**
 * Server-side handoff contract. Only opaque row identifiers may cross a
 * queue boundary. Device OAuth material, text, tool arguments, approvals,
 * result bodies and API keys have no representation here.
 */
export type PlanCheckpoint = Readonly<{
  account: string;
  conversation: number;
  turn: string;
  message: number;
  revision: number;
}>;

export interface PlanHandoffStore {
  // Read authoritative state under the same account/turn lock as the tool ledger.
  inspect(key: PlanCheckpoint): Promise<{
    owner: PlanCheckpoint;
    stopped: boolean;
    activeDevice: boolean;
    inFlight: boolean;
    pendingAction: boolean;
    accountConsent: boolean;
    backgroundConsentFor: string | null;
    expires: number;
  } | undefined>;

  // One transaction: revalidate consent, stop state, revision and expiry, fence
  // the phone and insert a unique (account,conversation,turn) queue entry.
  // A losing worker must never execute or resubmit the same model step.
  claimAndQueue(key: PlanCheckpoint): Promise<"accepted" | "stale">;
}

/** Must be supplied by an approved provider integration, never by an HTTP client. */
export interface VerifiedPlanRuntime {
  permitsContinuation(key: PlanCheckpoint): Promise<boolean>;
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const positive = (v: number) => Number.isSafeInteger(v) && v > 0;

// Server-only state and signed provider authorization are both mandatory.
export async function handoffAtBoundary(
  state: PlanHandoffStore,
  provider: VerifiedPlanRuntime | undefined,
  supplied: PlanCheckpoint,
): Promise<"disabled" | "denied" | "stale" | "accepted"> {
  if (!provider) return "disabled";
  const { account, conversation, turn, message, revision } = supplied;
  if (typeof account !== "string" || !uuid.test(account) || typeof turn !== "string" || !uuid.test(turn) ||
      !positive(conversation) || !positive(message) || !positive(revision)) return "denied";
  const key = Object.freeze({ account, conversation, turn, message, revision });
  const snapshot = await state.inspect(key);
  if (!snapshot || snapshot.owner.account !== account || snapshot.owner.conversation !== conversation ||
      snapshot.owner.turn !== turn || snapshot.owner.message !== message ||
      snapshot.owner.revision !== revision || snapshot.activeDevice !== true || snapshot.stopped !== false ||
      snapshot.inFlight !== false || snapshot.pendingAction !== false || snapshot.accountConsent !== true ||
      snapshot.backgroundConsentFor !== turn || !Number.isFinite(snapshot.expires) ||
      snapshot.expires <= Date.now()) return "denied";
  if (await provider.permitsContinuation(key) !== true || snapshot.expires <= Date.now()) return "denied";
  return state.claimAndQueue(key);
}

type Signed = Request & { account: string; token: string };
export function registerPlanContinuation(app: Express, queue?: PlanQueue,
    zoneOf?: (req: Request, requested?: unknown) => string) {
  const closed = Object.freeze({ available: false, code: "chatgpt_cloud_disabled", automaticFallback: false });
  const base = "/api/cloud/plan-continuation";
  const handoff = "/api/cloud/direct/:id/handoff";
  if (!queue) {
    app.get(base, (_req, res) => { res.set("Cache-Control", "no-store").json(closed); });
    app.post(handoff, (_req, res) => { res.set("Cache-Control", "no-store").status(403).json(closed); });
    app.get(base + "/:id", (_req, res) => { res.set("Cache-Control", "no-store").json({ state: "none" }); });
    return;
  }
  app.get(base, async (req, res) => {
    const ready = await queue.available((req as Signed).account).catch(() => false);
    res.set("Cache-Control", "no-store").json(ready
      ? { available: true, code: "chatgpt_cloud_ready", automaticFallback: false } : closed);
  });
  const route = (action: "handoff" | "status" | "stop" | "decision") =>
    async (req: Request, res: import("express").Response) => {
      res.set("Cache-Control", "no-store");
      const { account, token } = req as Signed;
      const conversation = Number(req.params.id), id = action === "status" ? "" : req.body?.turn;
      if (!positive(conversation) || conversation > 2147483647 || String(conversation) !== req.params.id ||
          action !== "status" && (typeof id !== "string" || !uuid.test(id) || id !== id.toLowerCase())) {
        res.status(400).json(closed);
        return;
      }
      const owner = { account, session: digest(token), conversation, id };
      try {
        if (action === "handoff") {
          const result = await queue.submit(owner, req.body, languageOf(req.body.sprache), zoneOf?.(req, req.body.zone) ?? "UTC");
          res.status(202).json(result);
        } else if (action === "status") {
          res.json(await queue.status(owner));
        } else if (action === "stop" && Object.keys(req.body).length === 1) {
          await queue.stop(account, conversation, id, owner.session);
          res.json(await queue.status(owner, true));
        } else if (action === "decision" && Object.keys(req.body).length === 3) {
          res.json(await queue.decide(owner, req.body.id, req.body.approved));
        } else res.status(400).json(closed);
      } catch (error) {
        const status = (error as {status?: number})?.status;
        res.status(status && [400,403,404,409,413,429].includes(status) ? status : 503).json(closed);
      }
    };
  app.post(handoff, route("handoff"));
  app.get(base + "/:id", route("status"));
  app.post(base + "/:id/stop", route("stop"));
  app.post(base + "/:id/decision", route("decision"));
}
