// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { checkSchedule } from "./workspace-calendar";
import { checkObservation } from "./workspace-evidence";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "check_observation":
      if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace") throw Error("Unavailable tool.");
      return checkObservation(input);
    case "check_schedule":
      if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace") throw Error("Unavailable tool.");
      return checkSchedule(input);
    default: throw Error("Unregistered module action");
  }
}
