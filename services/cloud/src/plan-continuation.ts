// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express } from "express";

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

// Internal seam for a future approved runtime. Deliberately not reachable
// from the public handlers below, a plan purchase, or an environment switch.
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

export function registerPlanContinuation(app: Express) {
  // Registered behind Lukas authentication. No grant acceptance, no state
  // changes, no provider calls and no automatic use of the Lukas allowance.
  const current = Object.freeze({ available: false, code: "chatgpt_cloud_disabled", automaticFallback: false });
  app.get("/api/cloud/plan-continuation", (_req, res) => {
    res.set("Cache-Control", "no-store").json(current);
  });
  app.post("/api/cloud/direct/:id/handoff", (_req, res) => {
    res.set("Cache-Control", "no-store").status(403).json(current);
  });
}
