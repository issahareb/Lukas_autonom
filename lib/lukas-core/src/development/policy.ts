// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { recordsPrompt } from "./backend";
import type { LukasProvider, ModelRoute } from "../modell/model-router";
import {
  assertLab,
  INFRA_RESERVE,
  OUTPUT_TOKENS,
  systemPrompt,
  type Edition,
  type Assignment,
  type CheckFailure,
} from "./project";

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export type Policy = {
  projectId: string;
  environmentId: string;
  token: string;
  dailyMicros: number;
  account: string;
  route: ModelRoute;
};

// No fallback to the host Railway identity, its environment, or a general account token.
export function readPolicy(env: NodeJS.ProcessEnv = process.env): Policy | null {
  const {
    LUKAS_LAB_ENABLED: enabled,
    LUKAS_LAB_PROJECT_ID: projectId = "",
    LUKAS_LAB_ENVIRONMENT_ID: environmentId = "",
    LUKAS_LAB_PROJECT_TOKEN: token = "",
    LUKAS_LAB_MODEL: spec = "",
    LUKAS_LAB_DAILY_MICROUSD: limit = "",
  } = env;
  const account = env.LUKAS_LAB_SPEND_ACCOUNT ?? env.LUKAS_SPEND_ACCOUNT ?? "";
  if (env.LUKAS_SPEND_ACCOUNT !== undefined && account !== env.LUKAS_SPEND_ACCOUNT) return null;
  const target = /^(openai|anthropic|google|local):([a-zA-Z0-9._:/-]{1,140})$/.exec(spec);
  if (
    enabled !== "true" ||
    Number(process.versions.node.split(".")[0]) < 22 ||
    !target ||
    !uuid.test(projectId) ||
    !uuid.test(environmentId) ||
    projectId.toLowerCase() === env.RAILWAY_PROJECT_ID?.toLowerCase() ||
    environmentId.toLowerCase() === env.RAILWAY_ENVIRONMENT_ID?.toLowerCase() ||
    !/^[a-zA-Z0-9_.-]{24,512}$/.test(token) ||
    token === env.RAILWAY_TOKEN ||
    token === env.RAILWAY_API_TOKEN ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(account) ||
    !/^[1-9]\d{0,8}$/.test(limit) ||
    Number(limit) < INFRA_RESERVE
  )
    return null;
  return {
    projectId,
    environmentId,
    token,
    dailyMicros: Number(limit),
    account,
    route: {
      provider: target[1] as LukasProvider,
      model: target[2],
      profile: "code",
      reason: "Isolated prototype",
    },
  };
}

export function enterpriseDeveloper(
  user: { id: string; role: string; active: boolean; trial: boolean } | null,
  allow = process.env.LUKAS_LAB_ENTERPRISE_USERS ?? "",
) {
  return (
    !!user &&
    user.active === true &&
    !user.trial &&
    (user.role === "owner" ||
      allow
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .includes(user.id))
  );
}

export type Usage = { input: number; output: number };
export type Draft = (
  assignment: Assignment,
  failure: CheckFailure | undefined,
  signal: AbortSignal,
  maximumMicros: number,
  measured?: (usage: Usage) => void,
) => Promise<string>;
export type Access = {
  allowed(owner: string): Promise<boolean>;
  canRun?(owner: string): Promise<boolean>;
  // Recheck local authorization, emergency stops and the application's own quotas.
  beforeAttempt(owner: string): Promise<(succeeded: boolean, usage?: Usage) => Promise<void>>;
};

export function modelDraft(policy: Policy, edition: Edition): Draft {
  return async (assignment, failure, signal, maximumMicros, measured) => {
    const { callLukasModel } = await import("../modell/model-client");
    assertLab(
      policy.account === (process.env.LUKAS_LAB_SPEND_ACCOUNT ?? process.env.LUKAS_SPEND_ACCOUNT),
      "budget-unavailable",
      503,
    );
    signal.throwIfAborted();
    const response = await callLukasModel({
      route: policy.route,
      maxTokens: OUTPUT_TOKENS,
      allowFallback: false,
      signal,
      attemptLimit: { account: policy.account, maximumMicros },
      quelle: "unteragent",
      dataCategory: edition === "enterprise" ? "enterprise" : undefined,
      messages: [
        { role: "system", content: systemPrompt + (assignment.storage ? "\n" + recordsPrompt : "") },
        { role: "user", content: JSON.stringify({ ...assignment, failure }) },
      ],
    });
    const usage = response.usage;
    if (
      usage &&
      usage.measured !== false &&
      [usage.rein, usage.raus].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      measured?.({ input: usage.rein, output: usage.raus });
    assertLab(
      !response.toolCalls.length &&
        response.route.provider === policy.route.provider &&
        response.route.model === policy.route.model,
      "model-unavailable",
      503,
    );
    return response.content;
  };
}
