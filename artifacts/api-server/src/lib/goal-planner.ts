// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libGoalPlannerMessages as localizedCopy } from "../locales/de";

import type { PlannedGoal } from "@workspace/lukas-core/usage/goal-budget";

export type GoalBrief = {
  text: string;
  reviewTask: string;
  plan?: PlannedGoal;
};

export function plannedMode() {
  const value = process.env.LUKAS_GOAL_PLANNER;
  if (value === undefined || value === "off") return false;
  if (value !== "reviewed") throw Error("Unbekannter Zielplaner");
  return true;
}

/** Planning is limited to the approved set in the active spend account.
 * An empty or invalid plan never drops through to the legacy scheduler. */
export async function plannedBrief(): Promise<GoalBrief | null> {
  const account = process.env.LUKAS_SPEND_ACCOUNT;
  if (!account || !/^[a-zA-Z0-9_-]{1,80}$/.test(account))
    throw Error(localizedCopy.plannedBriefProjectAccountMissing);
  const { pool } = await import("@workspace/db");
  const {
    rows: [choice],
  } = await pool.query<{
    contract_id: string;
    goal_id: number;
    title: string;
    description: string;
    acceptance: string;
    progress: string;
  }>(
    "SELECT contract_id,goal_id,title,description,acceptance,progress FROM lukas_plan_candidates " +
      "WHERE account_id=$1 ORDER BY score DESC, last_attempt_at ASC NULLS FIRST, goal_id LIMIT 1",
    [account],
  );
  if (!choice) return null;
  const {
    contract_id: contractId,
    goal_id: goalId,
    title,
    description,
    acceptance,
    progress,
  } = choice;
  if (
    title.length > 512 ||
    description.length > 6000 ||
    acceptance.length > 2000
  )
    throw Error(localizedCopy.plannedBriefSharedTargetTextTooLong);
  const reviewTask =
    localizedCopy.reviewTaskPlannedObjective +
    goalId +
    " " +
    JSON.stringify({ title, description, acceptance });
  const text = [
    localizedCopy.joinPassWorkExclusivelyReleasedTarget,
    reviewTask,
    localizedCopy.joinStatusLastRunUnconfirmedNote +
      JSON.stringify(progress.slice(0, 2000)),
    localizedCopy.joinCheckStatusBeforeTakingAny,
    localizedCopy.joinKeepResultConcreteProofAcceptance,
    localizedCopy.joinToolResponseAloneDoesNot,
    localizedCopy.joinExistingPermitsCostLimitsEmergency,
  ].join("\n");
  return { text, reviewTask, plan: { contractId, goalId, account } };
}
