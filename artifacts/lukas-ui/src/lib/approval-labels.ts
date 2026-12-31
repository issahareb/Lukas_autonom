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
export function offersTaskApproval(item: { tool: string; riskTier: string; conversationId?: number | null; sitzung?: boolean }, feed = false): boolean {
  // The server knows the website and the content of the request. Older servers do not say it.
  if (typeof item.sitzung === "boolean") return item.sitzung;
  return ["R0", "R1", "R2"].includes(item.riskTier)
    && !["mcp_call", "email_send", "send_sms", "ruf_an", "firmenwissen_speichern"].includes(item.tool)
    && ((feed && !("conversationId" in item)) || (item.conversationId ?? 0) > 0);
}

export function approvalScope(t: Translate, site?: string | null): string {
  return site ? t("Holds in this conversation for {site}. Lukas still asks each time before buying, sending, deleting or signing in.", { site })
    : t("Holds for this kind of action in this conversation. Lukas still asks each time about money, contracts, sending and deleting.");
}
