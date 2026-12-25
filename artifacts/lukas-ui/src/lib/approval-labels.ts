// SPDX-License-Identifier: AGPL-3.0-only
import type { useT } from "./i18n";

type Translate = ReturnType<typeof useT>;

// Translate display labels only. The API still receives the original IDs,
// action names, tool names and argument values.
export function riskLabel(tier: string, t: Translate): string {
  switch (tier) {
    case "R0":
    case "R1": return t("low risk");
    case "R2": return t("sensitive");
    case "R3": return t("high risk");
    default: return tier;
  }
}

export function approvalLabel(status: string, t: Translate): string {
  switch (status) {
    case "pending": return t("pending");
    case "allowed": return t("allowed");
    case "denied": return t("denied");
    case "expired": return t("expired");
    case "used": return t("used");
    default: return status;
  }
}

// The home feed omits conversationId. The server verifies scope on submission.
// An unknown tier is never advertised as suitable for a multi-call grant.
export function offersTaskApproval(item: { tool: string; riskTier: string; conversationId?: number | null }, feed = false): boolean {
  return ["R0", "R1", "R2"].includes(item.riskTier)
    && !["mcp_call", "email_send", "send_sms", "ruf_an", "firmenwissen_speichern"].includes(item.tool)
    && ((feed && !("conversationId" in item)) || (item.conversationId ?? 0) > 0);
}

export function approvalScope(t: Translate): string {
  return t("For this tool in the same conversation, even with different arguments. Defaults are up to 30 minutes and 25 calls.");
}
